import { getSupabaseAdmin } from "@/lib/inquiries/clients";
import { isGoogleMeasurementGranted, parseMeasurementChoice } from "@/lib/google-consent";
import { isMetaMeasurementEnabled } from "@/lib/meta-pixel";
import { clickRow } from "@/lib/whatsapp-reference";

export const preferredRegion = "sin1";
export const dynamic = "force-dynamic";

const attempts = new Map<string, { until: number; count: number }>();
function limited(request: Request) {
  const ip = request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for")?.split(",")[0] || "unknown";
  const now = Date.now();
  const entry = attempts.get(ip);
  if (entry && entry.until > now) return ++entry.count > 30;
  for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
  if (attempts.size >= 5000) return true;
  attempts.set(ip, { until: now + 60000, count: 1 });
  return false;
}

function reply(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });
}

function permitted(request: Request, choice?: unknown) {
  const country = request.headers.get("x-vercel-ip-country");
  const consent = parseMeasurementChoice(choice);
  return isMetaMeasurementEnabled(process.env.NEXT_PUBLIC_ANALYTICS_ENABLED, process.env.VERCEL_ENV)
    && (consent === "granted" || (!!country && isGoogleMeasurementGranted(consent, country)));
}

export function HEAD(request: Request) {
  return reply(permitted(request) ? 204 : 403);
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin !== "https://www.realismthrift.com" && origin !== "https://realismthrift.com") return reply(403);
  if (limited(request)) return reply(429);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply(415);
  const length = Number(request.headers.get("content-length"));
  if (!length || length > 8192) return reply(413);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return reply(400);
  if (!permitted(request, body.choice)) return reply(403);
  const row = clickRow(body);
  if (!row) return reply(400);

  try {
    const { error } = await getSupabaseAdmin().from("whatsapp_clicks").insert(row);
    if (!error || error.code === "23505") return reply(204);
  } catch {
    // Do not log advertising identifiers, the request or database error details.
  }
  console.warn("WhatsApp click storage unavailable");
  return reply(503);
}
