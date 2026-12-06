import { createClient } from "@supabase/supabase-js";

for (const path of [".env.local", ".env.outreach.local"]) {
  try { process.loadEnvFile(path); } catch (error) { if (error.code !== "ENOENT") throw error; }
}

const url = process.env.SUPABASE_URL?.trim();
const key = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !key) {
  throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) to verify Supabase outreach migrations.");
}

const requiredTables = [
  "outreach_contacts",
  "outreach_messages",
  "outreach_events",
  "outreach_preference_tokens",
];
const requiredFunctions = [
  "outreach_apply_unsubscribe",
  "outreach_attach_draft",
  "outreach_claim_send",
  "outreach_confirm_resubscribe",
  "outreach_execute",
  "outreach_import_contact",
  "outreach_import_existing_draft",
  "outreach_prepare_message",
  "outreach_preview_confirmation",
  "outreach_record_inbound",
  "outreach_request_resubscribe",
  "outreach_review_contact",
  "outreach_unsubscribe",
];

const client = createClient(url, key, {
  auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
});

try {
  const { data: tables, error: tablesError } = await client.rpc("outreach_execute", {
    p_query: "select table_name from information_schema.tables where table_schema='public' and table_name like 'outreach_%'",
    p_params: [],
  });
  if (tablesError || !Array.isArray(tables)) throw tablesError || new Error("outreach_execute_unavailable");

  const { data: functions, error: functionsError } = await client.rpc("outreach_execute", {
    p_query: "select distinct p.proname as name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'outreach%'",
    p_params: [],
  });
  if (functionsError || !Array.isArray(functions)) throw functionsError || new Error("outreach_functions_unavailable");

  const foundTables = new Set(tables.map(row => row.table_name));
  const foundFunctions = new Set(functions.map(row => row.name));
  const missingTables = requiredTables.filter(name => !foundTables.has(name));
  const missingFunctions = requiredFunctions.filter(name => !foundFunctions.has(name));

  if (missingTables.length || missingFunctions.length) {
    throw new Error(
      `Missing Supabase outreach objects (apply migrations under nextjs/supabase/migrations/): tables=[${missingTables.join(", ")}] functions=[${missingFunctions.join(", ")}]`,
    );
  }

  console.log("Supabase outreach schema, functions, and outreach_execute RPC are installed.");
} catch (error) {
  console.error("Supabase outreach migration check failed", {
    name: error?.name || "Error",
    code: error?.code,
    message: String(error?.message || error).replace(/https?:\/\/[^\s]+/g, "[redacted]"),
  });
  process.exitCode = 1;
}
