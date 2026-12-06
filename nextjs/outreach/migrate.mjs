import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";

for (const path of [".env.local", ".env.outreach.local"]) {
  try { process.loadEnvFile(path); } catch (error) { if (error.code !== "ENOENT") throw error; }
}

const url = process.env.SUPABASE_URL?.trim();
const key = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !key) {
  throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) to verify Supabase outreach readiness.");
}

const client = createClient(url, key, {
  auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
});

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const MISSING_HASH = "0".repeat(64);
const MISSING_TOKEN = "A".repeat(43);

async function execQuery(p_query, p_params = []) {
  return client.rpc("outreach_execute", { p_query, p_params });
}

async function expectDomainError(label, p_query, p_params, expectedMessage) {
  const { error } = await execQuery(p_query, p_params);
  assert.ok(error, `${label}: expected domain validation error '${expectedMessage}', got success`);
  assert.equal(error.code, "P0001", `${label}: expected PL/pgSQL P0001, got ${error.code} (${error.message})`);
  assert.equal(error.message, expectedMessage, `${label}: unexpected error message ${error.message}`);
}

try {
  // 1. Verify outreach_execute runs de-escalated under the least-privilege outreach_sql_executor role.
  const roleRes = await execQuery("select current_user as role_name");
  if (roleRes.error || !Array.isArray(roleRes.data)) {
    throw new Error(`outreach_execute unavailable: ${roleRes.error?.code || "invalid_response"}`);
  }
  assert.equal(roleRes.data[0]?.role_name, "outreach_sql_executor");

  // 2. Verify all 4 outreach tables are reachable via outreach_execute.
  for (const table of [
    "outreach_contacts",
    "outreach_messages",
    "outreach_events",
    "outreach_preference_tokens",
  ]) {
    const res = await execQuery(`select 1 from ${table} limit 0`);
    if (res.error || !Array.isArray(res.data)) {
      throw new Error(`Missing or inaccessible table ${table}: ${res.error?.code || "invalid_response"}`);
    }
  }

  // 3. Verify outreach_execute rejects non-outreach tables (including TABLE shorthand) and DELETE.
  for (const forbidden of [
    "select 1 from inquiries limit 0",
    "with x as (table inquiries) select * from x",
    "delete from outreach_contacts where false",
  ]) {
    const { error } = await execQuery(forbidden);
    assert.ok(error, `Expected outreach_execute to reject: ${forbidden}`);
  }

  // 4. Verify read-only / no-op outreach RPCs through outreach_execute (proving outreach_sql_executor
  //    has EXECUTE privileges on each function and exact overload signatures match).
  const claim5 = await execQuery(
    "select outreach_claim_send($1::uuid,$2,$3,$4::jsonb,$5::date) as result",
    [NIL_UUID, MISSING_HASH, 0, "[]", "1970-01-01"],
  );
  if (claim5.error || !Array.isArray(claim5.data)) {
    throw new Error(`5-arg outreach_claim_send missing or failed: ${claim5.error?.code || claim5.error?.message}`);
  }
  assert.equal(claim5.data[0]?.result?.status, "quota_snapshot_stale");

  const preview = await execQuery("select outreach_preview_confirmation($1) as result", [MISSING_HASH]);
  if (preview.error || !Array.isArray(preview.data)) throw new Error(`outreach_preview_confirmation failed: ${preview.error?.code}`);
  assert.equal(preview.data[0]?.result?.status, "invalid");

  const confirm = await execQuery("select outreach_confirm_resubscribe($1) as result", [MISSING_HASH]);
  if (confirm.error || !Array.isArray(confirm.data)) throw new Error(`outreach_confirm_resubscribe failed: ${confirm.error?.code}`);
  assert.equal(confirm.data[0]?.result?.status, "invalid");

  const unsub = await execQuery("select outreach_unsubscribe($1,$2) as ok", [MISSING_TOKEN, "release_check"]);
  if (unsub.error || !Array.isArray(unsub.data)) throw new Error(`outreach_unsubscribe failed: ${unsub.error?.code}`);
  assert.equal(unsub.data[0]?.ok, false);

  const attach = await execQuery("select outreach_attach_draft($1::uuid,$2) as ok", [NIL_UUID, "check_only"]);
  if (attach.error || !Array.isArray(attach.data)) throw new Error(`outreach_attach_draft failed: ${attach.error?.code}`);
  assert.equal(attach.data[0]?.ok, false);

  const review = await execQuery("select outreach_review_contact($1::uuid,$2) as ok", [NIL_UUID, "check_only"]);
  if (review.error || !Array.isArray(review.data)) throw new Error(`outreach_review_contact failed: ${review.error?.code}`);
  assert.equal(review.data[0]?.ok, false);

  // 5. Verify core mutating business functions are callable under outreach_sql_executor using
  //    early validation errors (zero writes).
  await expectDomainError(
    "outreach_import_contact",
    "select outreach_import_contact($1,$2,$3,$4)",
    ["", "", null, null],
    "invalid_contact",
  );
  await expectDomainError(
    "outreach_prepare_message",
    "select outreach_prepare_message($1::uuid,$2)",
    [NIL_UUID, "cold_marketing"],
    "contact_blocked",
  );
  await expectDomainError(
    "outreach_import_existing_draft",
    "select outreach_import_existing_draft($1::uuid,$2,$3,$4)",
    [NIL_UUID, "!", "!", ""],
    "invalid_draft",
  );
  await expectDomainError(
    "outreach_record_inbound",
    "select outreach_record_inbound($1::uuid,$2,$3,$4::jsonb)",
    [NIL_UUID, "release_check", "invalid_kind", "{}"],
    "invalid_inbound_kind",
  );

  // 6. Verify outreach_request_resubscribe is exposed in PostgREST's OpenAPI schema under service_role
  //    (read-only, avoids writing rate-limit events).
  const specResponse = await fetch(`${url.replace(/\/$/, "")}/rest/v1/`, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/openapi+json" },
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(specResponse.ok, true, `Failed to read PostgREST OpenAPI spec (${specResponse.status})`);
  const spec = await specResponse.json();
  assert.ok(spec?.paths?.["/rpc/outreach_request_resubscribe"]?.post, "Missing /rpc/outreach_request_resubscribe in PostgREST schema");

  console.log("Supabase outreach tables, least-privilege outreach_sql_executor role, 5-argument outreach_claim_send, and all core business functions verified.");
} catch (error) {
  console.error("Supabase outreach migration check failed", {
    name: error?.name || "Error",
    code: error?.code,
    message: String(error?.message || error).replace(/https?:\/\/[^\s]+/g, "[redacted]"),
  });
  process.exitCode = 1;
}
