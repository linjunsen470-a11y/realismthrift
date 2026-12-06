import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { OutreachError, requiredSetting } from "./config";

type QueryResult<T> = { rows: T[] };

type OutreachDatabase = {
  execute<T = Record<string, unknown>>(query: SQL): Promise<QueryResult<T>>;
};

let client: SupabaseClient | undefined;
const dialect = new PgDialect();

function supabaseClient() {
  // Lazy initialization keeps the site build independent of outreach credentials.
  return client ??= createClient(
    requiredSetting("SUPABASE_URL"),
    requiredSetting("SUPABASE_SERVICE_ROLE_KEY"),
    {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    },
  );
}

function serializeParameter(value: unknown): unknown {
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
