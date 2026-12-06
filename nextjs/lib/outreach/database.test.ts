import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { outreachDatabase } from "./database";

describe("outreachDatabase Supabase RPC adapter", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_test_only");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("compiles Drizzle SQL templates and serializes parameters for outreach_execute", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      expect(request.url).toBe("https://supabase.example.test/rest/v1/rpc/outreach_execute");
      expect(request.headers.get("apikey")).toBe("sb_secret_test_only");
      expect(request.headers.get("authorization")).toBe("Bearer sb_secret_test_only");
      const body = await request.json();
      expect(body).toEqual({
        p_query: "select $1,$2,$3,$4,$5,$6,$7",
        p_params: [
          "buyer@example.com",
          "2026-12-06T00:00:00.000Z",
          "42",
          '{"note":"$1 price"}',
          10,
          true,
          null,
        ],
      });
      return new Response(JSON.stringify([{ ok: true }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await outreachDatabase().execute<{ ok: boolean }>(
      sql`select ${"buyer@example.com"},${new Date("2026-12-06T00:00:00.000Z")},${BigInt(42)},${{ note: "$1 price" }},${10},${true},${null}`,
    );

    expect(result).toEqual({ rows: [{ ok: true }] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to SUPABASE_SERVICE_ROLE_KEY when SUPABASE_SECRET_KEY is not configured", async () => {
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "legacy_service_role_jwt");

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      expect(request.headers.get("apikey")).toBe("legacy_service_role_jwt");
      expect(request.headers.get("authorization")).toBe("Bearer legacy_service_role_jwt");
      return new Response(JSON.stringify([{ id: "contact-1" }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await outreachDatabase().execute<{ id: string }>(sql`select id from outreach_contacts`);
    expect(result).toEqual({ rows: [{ id: "contact-1" }] });
  });

  it("recovers from PostgREST PGRST303 future-issued JWT rejections using SUPABASE_SERVICE_ROLE_KEY", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "legacy_service_role_jwt");
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const authHeaders: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      authHeaders.push(request.headers.get("authorization") || "");
      if (authHeaders.length === 1) {
        return new Response(JSON.stringify({ code: "PGRST303", message: "JWT issued at future" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify([{ status: "claimed" }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await outreachDatabase().execute<{ status: string }>(sql`select 'claimed' as status`);
    expect(result).toEqual({ rows: [{ status: "claimed" }] });
    expect(authHeaders).toEqual(["Bearer sb_secret_test_only", "Bearer legacy_service_role_jwt"]);
  });

  it("fails closed when Supabase credentials are missing or RPC returns an error", async () => {
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    await expect(outreachDatabase().execute(sql`select 1`)).rejects.toMatchObject({
      code: "service_unavailable",
      status: 503,
    });

    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_test_only");
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ message: "boom" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;

    await expect(outreachDatabase().execute(sql`select 1`)).rejects.toMatchObject({
      code: "database_unavailable",
      status: 503,
    });
  });
});
