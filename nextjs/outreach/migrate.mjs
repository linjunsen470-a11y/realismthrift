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

async function checkTable(table) {
  const { data, error } = await client.rpc("outreach_execute", {
    p_query: `select 1 from ${table} limit 0`,
    p_params: [],
  });
  if (error || !Array.isArray(data)) {
    throw new Error(`Missing or inaccessible table ${table}: ${error?.code || "invalid_response"}`);
  }
}

try {
  // 1. Verify all 4 outreach tables are reachable via outreach_execute.
  for (const table of [
    "outreach_contacts",
    "outreach_messages",
    "outreach_events",
    "outreach_preference_tokens",
  ]) {
    await checkTable(table);
  }

  // 2. Verify outreach_execute rejects non-outreach tables and DELETE statements.
  for (const forbidden of [
    "select 1 from inquiries limit 0",
    "delete from outreach_contacts where false",
  ]) {
    const { error } = await client.rpc("outreach_execute", { p_query: forbidden, p_params: [] });
    assert.ok(error, `Expected outreach_execute to reject: ${forbidden}`);
  }

  // 3. Verify the exact 5-argument outreach_claim_send(uuid,text,integer,jsonb,date) overload
  //    using a stale date so it returns immediately without mutating state.
  const claim5 = await client.rpc("outreach_claim_send", {
    p_message: NIL_UUID,
    p_fingerprint: MISSING_HASH,
    p_version: 0,
    p_gmail_ids: [],
    p_day: "1970-01-01",
  });
  if (claim5.error) throw new Error(`5-arg outreach_claim_send missing or failed: ${claim5.error.code || claim5.error.message}`);
  assert.equal(claim5.data?.status, "quota_snapshot_stale");

  // 4. Verify key read-only / no-op outreach RPCs are callable under service_role.
  const preview = await client.rpc("outreach_preview_confirmation", { p_hash: MISSING_HASH });
  if (preview.error) throw new Error(`outreach_preview_confirmation failed: ${preview.error.code || preview.error.message}`);
  assert.equal(preview.data?.status, "invalid");

  const confirm = await client.rpc("outreach_confirm_resubscribe", { p_hash: MISSING_HASH });
  if (confirm.error) throw new Error(`outreach_confirm_resubscribe failed: ${confirm.error.code || confirm.error.message}`);
  assert.equal(confirm.data?.status, "invalid");

  const unsub = await client.rpc("outreach_unsubscribe", { p_token: MISSING_TOKEN, p_source: "release_check" });
  if (unsub.error) throw new Error(`outreach_unsubscribe failed: ${unsub.error.code || unsub.error.message}`);
  assert.equal(unsub.data, false);

  const attach = await client.rpc("outreach_attach_draft", { p_message: NIL_UUID, p_draft: "check_only" });
  if (attach.error) throw new Error(`outreach_attach_draft failed: ${attach.error.code || attach.error.message}`);
  assert.equal(attach.data, false);

  const review = await client.rpc("outreach_review_contact", { p_contact: NIL_UUID, p_note: "check_only" });
  if (review.error) throw new Error(`outreach_review_contact failed: ${review.error.code || review.error.message}`);
  assert.equal(review.data, false);

  console.log("Supabase outreach tables, 5-argument outreach_claim_send, preference RPCs, and narrowed outreach_execute verified.");
} catch (error) {
  console.error("Supabase outreach migration check failed", {
    name: error?.name || "Error",
    code: error?.code,
    message: String(error?.message || error).replace(/https?:\/\/[^\s]+/g, "[redacted]"),
  });
  process.exitCode = 1;
}
