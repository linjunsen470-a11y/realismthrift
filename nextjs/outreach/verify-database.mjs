import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

for (const path of [".env.local", ".env.outreach.local"]) {
  try { process.loadEnvFile(path); } catch (error) { if (error.code !== "ENOENT") throw error; }
}

const url = process.env.SUPABASE_URL?.trim();
const key = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !key) throw new Error("Configure SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) for an isolated Supabase test database first.");
if (process.env.OUTREACH_DATABASE_TEST_ALLOWED !== "true") throw new Error("Set OUTREACH_DATABASE_TEST_ALLOWED=true only for an isolated test database.");

const client = createClient(url, key, {
  auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
});

async function query(sqlText, params = []) {
  const { data, error } = await client.rpc("outreach_execute", {
    p_query: sqlText,
    p_params: params,
  });
  if (error || !Array.isArray(data)) {
    throw error || new Error("outreach_execute_failed");
  }
  return data;
}

const tag = randomUUID();
const verifyEmail = `verify-${tag}@example.invalid`;
const quotaEmail = `quota-${tag}@example.invalid`;
const quotaSender = `quota-${tag}@example.invalid`;

try {
  const [{ id: contactId }] = await query(
    "select outreach_import_contact($1,$2,$3,$4) as id",
    [verifyEmail, "database_test", "$1 Verify Wholesale", "US"],
  );
  const [importedContact] = await query(
    "select marketing_status,unsubscribe_token,preference_version,company from outreach_contacts where id=$1::uuid",
    [contactId],
  );
  assert.equal(importedContact.marketing_status, "held");
  assert.equal(importedContact.company, "$1 Verify Wholesale");

  const [{ result: preparedMsg }] = await query(
    "select outreach_prepare_message($1::uuid) as result",
    [contactId],
  );
  const draftMsgId = preparedMsg.outreach_id;
  const [{ ok: attached }] = await query(
    "select outreach_attach_draft($1::uuid,$2) as ok",
    [draftMsgId, `fixture_${tag}`],
  );
  assert.equal(attached, true);

  const token = importedContact.unsubscribe_token;
  const [{ ok: unsubscribed }] = await query(
    "select outreach_unsubscribe($1,$2) as ok",
    [token, "test"],
  );
  assert.equal(unsubscribed, true);

  const [{ status: cancelledStatus }] = await query(
    "select status from outreach_messages where id=$1::uuid",
    [draftMsgId],
  );
  assert.equal(cancelledStatus, "cancelled");

  const [{ preference_version: versionAfterUnsub }] = await query(
    "select preference_version from outreach_contacts where id=$1::uuid",
    [contactId],
  );
  await query("select outreach_unsubscribe($1,$2)", [token, "test"]);
  const [{ preference_version: versionAfterRepeat }] = await query(
    "select preference_version from outreach_contacts where id=$1::uuid",
    [contactId],
  );
  assert.equal(versionAfterRepeat, versionAfterUnsub);

  await query("select outreach_import_contact($1,$2)", [verifyEmail, "second_import"]);
  const [{ marketing_status: statusAfterReimport }] = await query(
    "select marketing_status from outreach_contacts where id=$1::uuid",
    [contactId],
  );
  assert.equal(statusAfterReimport, "unsubscribed");

  const hash1 = "a".repeat(64);
  const hash2 = "b".repeat(64);
  const hash3 = "c".repeat(64);

  const [{ result: req1 }] = await query(
    "select outreach_request_resubscribe($1,$2,$3,$4) as result",
    [verifyEmail, `${tag}-email`, `${tag}-ip`, hash1],
  );
  assert.equal(req1.email, verifyEmail);

  const [{ result: preview1 }] = await query(
    "select outreach_preview_confirmation($1) as result",
    [hash1],
  );
  assert.equal(preview1.status, "ready");
  const [{ marketing_status: statusAfterPreview }] = await query(
    "select marketing_status from outreach_contacts where id=$1::uuid",
    [contactId],
  );
  assert.equal(statusAfterPreview, "unsubscribed");

  const [{ result: confirm1 }] = await query(
    "select outreach_confirm_resubscribe($1) as result",
    [hash1],
  );
  assert.equal(confirm1.status, "confirmed");
  const [{ result: confirm1Again }] = await query(
    "select outreach_confirm_resubscribe($1) as result",
    [hash1],
  );
  assert.equal(confirm1Again.status, "already_confirmed");

  const [{ status: oldDraftStillCancelled }] = await query(
    "select status from outreach_messages where id=$1::uuid",
    [draftMsgId],
  );
  assert.equal(oldDraftStillCancelled, "cancelled");

  const [{ result: reqCooldown }] = await query(
    "select outreach_request_resubscribe($1,$2,$3,$4) as result",
    [verifyEmail, `${tag}-email`, `${tag}-ip`, hash2],
  );
  assert.equal("email" in reqCooldown, false);

  await query(
    "update outreach_events set created_at=now()-interval '2 hours' where kind='request_email' and rate_key=$1",
    [`${tag}-email`],
  );
  await query(
    "select outreach_request_resubscribe($1,$2,$3,$4)",
    [verifyEmail, `${tag}-email`, `${tag}-ip`, hash2],
  );
  await query("select outreach_unsubscribe($1,$2)", [token, "test"]);
  const [{ result: confirmChanged }] = await query(
    "select outreach_confirm_resubscribe($1) as result",
    [hash2],
  );
  assert.equal(confirmChanged.status, "changed");

  await query(
    "update outreach_events set created_at=now()-interval '2 hours' where kind='request_email' and rate_key=$1",
    [`${tag}-email`],
  );
  await query(
    "select outreach_request_resubscribe($1,$2,$3,$4)",
    [verifyEmail, `${tag}-email`, `${tag}-ip`, hash3],
  );
  await query(
    "select outreach_record_inbound($1::uuid,$2,$3,$4::jsonb)",
    [contactId, `test-${tag}-complaint`, "complaint", JSON.stringify({ note: "returning $5 complaint" })],
  );
  const [{ result: confirmBlocked }] = await query(
    "select outreach_confirm_resubscribe($1) as result",
    [hash3],
  );
  assert.equal(confirmBlocked.status, "unavailable");

  const [{ count: tokenCountBefore }] = await query(
    "select count(*)::integer as count from outreach_preference_tokens where contact_id=$1::uuid",
    [contactId],
  );
  await query(
    "select outreach_request_resubscribe($1,$2,$3,$4)",
    [verifyEmail, `${tag}-fresh`, `${tag}-fresh-ip`, "d".repeat(64)],
  );
  const [{ count: tokenCountAfter }] = await query(
    "select count(*)::integer as count from outreach_preference_tokens where contact_id=$1::uuid",
    [contactId],
  );
  assert.equal(tokenCountAfter, tokenCountBefore);

  const [{ result: unknownReq }] = await query(
    "select outreach_request_resubscribe($1,$2,$3,$4) as result",
    [`unknown-${tag}@example.invalid`, `${tag}-unknown`, `${tag}-unknown-ip`, "e".repeat(64)],
  );
  assert.equal(unknownReq.status, "accepted");
  assert.equal("email" in unknownReq, false);

  for (let i = 1; i <= 5; i += 1) {
    const [{ result: r }] = await query(
      "select outreach_request_resubscribe($1,$2,$3,$4) as result",
      [`unknown-${tag}@example.invalid`, `${tag}-limit-${i}`, `${tag}-limit-ip`, "e".repeat(64)],
    );
    assert.equal(r.status, "accepted");
  }
  const [{ result: rateLimited }] = await query(
    "select outreach_request_resubscribe($1,$2,$3,$4) as result",
    [`unknown-${tag}@example.invalid`, `${tag}-limit-6`, `${tag}-limit-ip`, "e".repeat(64)],
  );
  assert.equal(rateLimited.status, "rate_limited");
  console.log("Supabase outreach preference assertions passed.");

  // Concurrent calls need committed shared fixtures; use an unreachable address and a separate sender.
  const [{ id: quotaContactId }] = await query(
    "select outreach_import_contact($1,$2) as id",
    [quotaEmail, "database_concurrency_test"],
  );
  const prepared = await query(
    "insert into outreach_messages(contact_id,purpose,sender,draft_id) select $1::uuid,'cold_marketing',$2,'fixture_'||n from generate_series(1,55) n returning id",
    [quotaContactId, quotaSender],
  );
  const [{ preference_version: version }] = await query(
    "select preference_version from outreach_contacts where id=$1::uuid",
    [quotaContactId],
  );
  const claims = await Promise.all(
    prepared.map(message =>
      query(
        "select outreach_claim_send($1::uuid,$2,$3,$4::jsonb,timezone('Asia/Shanghai',now())::date) as result",
        [message.id, "f".repeat(64), version, "[]"],
      ),
    ),
  );
  assert.equal(claims.filter(rows => rows[0].result.status === "claimed").length, 50);
  assert.equal(claims.filter(rows => rows[0].result.status === "daily_limit").length, 5);
  const [duplicate] = await query(
    "select outreach_claim_send($1::uuid,$2,$3,$4::jsonb,timezone('Asia/Shanghai',now())::date) as result",
    [prepared[0].id, "f".repeat(64), version, "[]"],
  );
  assert.notEqual(duplicate.result.status, "claimed");
  console.log("55 concurrent claims via Supabase RPC: exactly 50 reserved; duplicate claim refused.");
} catch (error) {
  console.error("Supabase database verification failed", {
    name: error?.name || "Error",
    code: error?.code,
    message: String(error?.message || error).replace(/https?:\/\/[^\s]+/g, "[redacted]"),
  });
  process.exitCode = 1;
} finally {
  // Remove synthetic @example.invalid verification rows and rate-limit events.
  try {
    await query("delete from outreach_events where rate_key like $1", [`${tag}%`]);
    await query(
      "delete from outreach_events where contact_id in (select id from outreach_contacts where email in ($1,$2))",
      [verifyEmail, quotaEmail],
    );
    await query(
      "delete from outreach_preference_tokens where contact_id in (select id from outreach_contacts where email in ($1,$2))",
      [verifyEmail, quotaEmail],
    );
    await query(
      "delete from outreach_messages where contact_id in (select id from outreach_contacts where email in ($1,$2))",
      [verifyEmail, quotaEmail],
    );
    await query(
      "delete from outreach_contacts where email in ($1,$2)",
      [verifyEmail, quotaEmail],
    );
  } catch { /* Best-effort fixture cleanup. */ }
}
