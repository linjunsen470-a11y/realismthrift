import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

for (const path of [".env.local", ".env.outreach.local"]) {
  try { process.loadEnvFile(path); } catch (error) { if (error.code !== "ENOENT") throw error; }
}

const PRODUCTION_PROJECT_HOST = "tjbeeackrjpojejxhnzq.supabase.co";
const url = process.env.OUTREACH_TEST_SUPABASE_URL?.trim();
const key =
  process.env.OUTREACH_TEST_SUPABASE_SECRET_KEY?.trim() ||
  process.env.OUTREACH_TEST_SUPABASE_SERVICE_ROLE_KEY?.trim();

if (!url || !key) {
  throw new Error(
    "Configure isolated test credentials OUTREACH_TEST_SUPABASE_URL and OUTREACH_TEST_SUPABASE_SECRET_KEY (or OUTREACH_TEST_SUPABASE_SERVICE_ROLE_KEY). Never reuse production SUPABASE_URL.",
  );
}
if (process.env.OUTREACH_DATABASE_TEST_ALLOWED !== "true") {
  throw new Error("Set OUTREACH_DATABASE_TEST_ALLOWED=true only for an isolated test database.");
}
const parsedUrl = new URL(url);
const isLoopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsedUrl.hostname);
if (
  parsedUrl.hostname === PRODUCTION_PROJECT_HOST ||
  (!isLoopback && process.env.SUPABASE_URL?.trim() && parsedUrl.origin === new URL(process.env.SUPABASE_URL.trim()).origin)
) {
  throw new Error("Refusing to run destructive database verification against the production Supabase project.");
}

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
const hashFor = label => createHash("sha256").update(`${tag}:${label}`).digest("hex");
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

  const hash1 = hashFor("resub-1");
  const hash2 = hashFor("resub-2");
  const hash3 = hashFor("resub-3");
  const hash4 = hashFor("resub-4");
  const hash5 = hashFor("resub-5");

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
    [verifyEmail, `${tag}-fresh`, `${tag}-fresh-ip`, hash4],
  );
  const [{ count: tokenCountAfter }] = await query(
    "select count(*)::integer as count from outreach_preference_tokens where contact_id=$1::uuid",
    [contactId],
  );
  assert.equal(tokenCountAfter, tokenCountBefore);

  const [{ result: unknownReq }] = await query(
    "select outreach_request_resubscribe($1,$2,$3,$4) as result",
    [`unknown-${tag}@example.invalid`, `${tag}-unknown`, `${tag}-unknown-ip`, hash5],
  );
  assert.equal(unknownReq.status, "accepted");
  assert.equal("email" in unknownReq, false);

  for (let i = 1; i <= 5; i += 1) {
    const [{ result: r }] = await query(
      "select outreach_request_resubscribe($1,$2,$3,$4) as result",
      [`unknown-${tag}@example.invalid`, `${tag}-limit-${i}`, `${tag}-limit-ip`, hashFor(`limit-${i}`)],
    );
    assert.equal(r.status, "accepted");
  }
  const [{ result: rateLimited }] = await query(
    "select outreach_request_resubscribe($1,$2,$3,$4) as result",
    [`unknown-${tag}@example.invalid`, `${tag}-limit-6`, `${tag}-limit-ip`, hashFor("limit-6")],
  );
  assert.equal(rateLimited.status, "rate_limited");
  console.log("Isolated Supabase outreach preference assertions passed.");

  // Concurrent calls need committed shared fixtures; use an unreachable address and a separate sender.
  const [{ id: quotaContactId }] = await query(
    "select outreach_import_contact($1,$2) as id",
    [quotaEmail, "database_concurrency_test"],
  );
  const fixtureRows = Array.from({ length: 155 }, (_, i) => ({
    contact_id: quotaContactId,
    purpose: "cold_marketing",
    sender: quotaSender,
    draft_id: `fixture_${tag}_${i + 1}`,
  }));
  const { data: prepared, error: insertError } = await client
    .from("outreach_messages")
    .insert(fixtureRows)
    .select("id");
  if (insertError || !prepared?.length) throw insertError || new Error("fixture_insert_failed");

  const [{ preference_version: version }] = await query(
    "select preference_version from outreach_contacts where id=$1::uuid",
    [quotaContactId],
  );
  const claims = await Promise.all(
    prepared.map(message =>
      query(
        "select outreach_claim_send($1::uuid,$2,$3,$4::jsonb,timezone('Asia/Shanghai',now())::date) as result",
        [message.id, hashFor("fingerprint"), version, "[]"],
      ),
    ),
  );
  assert.equal(claims.filter(rows => rows[0].result.status === "claimed").length, 150);
  assert.equal(claims.filter(rows => rows[0].result.status === "daily_limit").length, 5);
  const [duplicate] = await query(
    "select outreach_claim_send($1::uuid,$2,$3,$4::jsonb,timezone('Asia/Shanghai',now())::date) as result",
    [prepared[0].id, hashFor("fingerprint"), version, "[]"],
  );
  assert.notEqual(duplicate.result.status, "claimed");
  console.log("155 concurrent claims via isolated Supabase RPC: exactly 150 reserved; duplicate claim refused.");
} catch (error) {
  console.error("Isolated Supabase database verification failed", {
    name: error?.name || "Error",
    code: error?.code,
    message: String(error?.message || error).replace(/https?:\/\/[^\s]+/g, "[redacted]"),
  });
  process.exitCode = 1;
} finally {
  // Remove synthetic @example.invalid verification rows using direct PostgREST service_role deletes
  // (outreach_execute intentionally forbids DELETE statements).
  try {
    await client.from("outreach_events").delete().like("rate_key", `${tag}%`);
    const { data: contacts } = await client
      .from("outreach_contacts")
      .select("id")
      .in("email", [verifyEmail, quotaEmail]);
    const ids = (contacts || []).map(row => row.id);
    if (ids.length) {
      await client.from("outreach_events").delete().in("contact_id", ids);
      await client.from("outreach_preference_tokens").delete().in("contact_id", ids);
      await client.from("outreach_messages").delete().in("contact_id", ids);
      await client.from("outreach_contacts").delete().in("id", ids);
    }
  } catch { /* Best-effort fixture cleanup on the isolated test database. */ }
}
