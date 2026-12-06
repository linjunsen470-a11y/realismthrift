import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

for (const path of [".env.local", ".env.outreach.local"]) {
  try { process.loadEnvFile(path); } catch (error) { if (error.code !== "ENOENT") throw error; }
}
if (process.env.OUTREACH_DATABASE_TEST_ALLOWED !== "true") throw new Error("isolated_database_required");

const url = process.env.SUPABASE_URL?.trim();
const key = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !key) throw new Error("supabase_credentials_required");

const client = createClient(url, key, {
  auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
});

async function query(sqlText, params = []) {
  const { data, error } = await client.rpc("outreach_execute", {
    p_query: sqlText,
    p_params: params,
  });
  if (error || !Array.isArray(data)) throw error || new Error("outreach_execute_failed");
  return data;
}

const base = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3101";
const origin = process.env.OUTREACH_SITE_ORIGIN || "https://www.realismthrift.com";
const tag = randomUUID();
const email = `http-${tag}@example.invalid`;

try {
  const [{ id }] = await query("select outreach_import_contact($1,$2) as id", [email, "isolated HTTP verification"]);
  const [{ message }] = await query("select outreach_prepare_message($1::uuid) as message", [id]);
  await query("select outreach_attach_draft($1::uuid,$2)", [message.outreach_id, `fixture_${randomUUID()}`]);
  const token = message.unsubscribe_token;
  async function contact() {
    return (await query("select marketing_status,preference_version from outreach_contacts where id=$1::uuid", [id]))[0];
  }
  const endpoint = `${base}/api/email-preferences/one-click?token=${token}`;
  const before = await contact();
  const get = await fetch(endpoint, { redirect: "manual" });
  assert.equal(get.status, 303);
  assert.deepEqual(await contact(), before);
  const post = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click", redirect: "manual" });
  assert.equal(post.status, 204);
  assert.equal(post.headers.get("location"), null);
  const after = await contact();
  assert.equal(after.marketing_status, "unsubscribed");
  const [{ status }] = await query("select status from outreach_messages where id=$1::uuid", [message.outreach_id]);
  assert.equal(status, "cancelled");
  const form = new FormData(); form.set("List-Unsubscribe", "One-Click");
  assert.equal((await fetch(endpoint, { method: "POST", body: form })).status, 204);
  assert.deepEqual(await contact(), after);
  const confirmation = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(confirmation).digest("hex");
  await query("select outreach_request_resubscribe($1,$2,$3,$4)", [email, `${tag}-ek`, `${tag}-ip`, hash]);
  async function action(name) {
    const response = await fetch(`${base}/api/email-preferences`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ action: name, token: confirmation }) });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    return response.json();
  }
  assert.equal((await action("preview_confirmation")).status, "ready");
  assert.deepEqual(await contact(), after);
  assert.equal((await action("confirm_resubscribe")).status, "confirmed");
  assert.equal((await action("confirm_resubscribe")).status, "already_confirmed");
  assert.equal((await contact()).marketing_status, "eligible");
  assert.equal((await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" })).status, 204);
  assert.equal((await action("confirm_resubscribe")).status, "changed");
  assert.equal((await contact()).marketing_status, "unsubscribed");
  const mcp = await fetch(`${base}/api/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(mcp.status, 401);
  assert.match(mcp.headers.get("www-authenticate"), /oauth-protected-resource/);
  console.log("Live HTTP + isolated Supabase verified: scanner GET, URL-encoded/multipart one-click, idempotence, draft cancellation, read-only preview, explicit confirmation, newer unsubscribe, MCP 401. No email sent.");
} finally {
  try {
    await query("delete from outreach_events where rate_key like $1", [`${tag}%`]);
    await query("delete from outreach_events where contact_id in (select id from outreach_contacts where email=$1)", [email]);
    await query("delete from outreach_preference_tokens where contact_id in (select id from outreach_contacts where email=$1)", [email]);
    await query("delete from outreach_messages where contact_id in (select id from outreach_contacts where email=$1)", [email]);
    await query("delete from outreach_contacts where email=$1", [email]);
  } catch { /* Best-effort fixture cleanup. */ }
}
