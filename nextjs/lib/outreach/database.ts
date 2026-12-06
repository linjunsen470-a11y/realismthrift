import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { createSupabaseAuthRetryFetch } from "../inquiries/supabase-fetch";
import { OutreachError, requiredSetting } from "./config";

type QueryResult<T> = { rows: T[] };

type OutreachDatabase = {
  execute<T = Record<string, unknown>>(query: SQL): Promise<QueryResult<T>>;
};

let client: SupabaseClient | undefined;
let clientConfigKey: string | undefined;
const dialect = new PgDialect();

function supabaseClient() {
  // Lazy initialization keeps the site build independent of outreach credentials.
  const url = requiredSetting("SUPABASE_URL");
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim() || "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  const apiKey = secretKey || serviceRoleKey;
  if (!apiKey) throw new OutreachError("service_unavailable");

  const configKey = `${url}\0${apiKey}\0${secretKey ? serviceRoleKey : ""}`;
  if (client && clientConfigKey === configKey) return client;

  client = createClient(url, apiKey, {
    global: {
      fetch: createSupabaseAuthRetryFetch(
        (...args) => globalThis.fetch(...args),
        undefined,
        secretKey && serviceRoleKey
          ? { origin: new URL(url).origin, secretKey, serviceRoleKey }
          : undefined,
      ),
    },
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
  clientConfigKey = configKey;
  return client;
}

function serializeParameter(value: unknown): unknown {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return value;
}

/**
 * Keep the existing Drizzle SQL-template API while moving execution to Supabase.
 *
 * The RPC is restricted to service_role. Its PostgreSQL implementation safely
 * quotes the parameter array before executing the compiled statement; raw query
 * text never comes from an HTTP request or browser input.
 */
export function outreachDatabase(): OutreachDatabase {
  return {
    async execute<T = Record<string, unknown>>(query: SQL): Promise<QueryResult<T>> {
      const compiled = dialect.sqlToQuery(query);
      const { data, error } = await supabaseClient().rpc("outreach_execute", {
        p_query: compiled.sql,
        p_params: compiled.params.map(serializeParameter),
      });

      if (error || !Array.isArray(data)) {
        throw new OutreachError("database_unavailable", 503);
      }

      return { rows: data as T[] };
    },
  };
}
