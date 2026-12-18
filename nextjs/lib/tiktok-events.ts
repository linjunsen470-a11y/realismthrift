import { splitLocale } from "./i18n/routing";
import { technicalIp, technicalUserAgent } from "./measurement-client";
import { isMetaEventId, isMetaMeasurementEnabled } from "./meta-pixel";
import { resolveTikTokPixelId } from "./tiktok-pixel";

const inquiryPages = new Set(["/", "/contact-us", "/how-to-order", "/used-brand-clothes", "/used-brand-shoes", "/used-brand-bag"]);

function tikTokCookies(header: string | null) {
  const user: { ttp?: string; ttclid?: string } = {};
  for (const part of (header ?? "").split(";")) {
    const match = /^(_ttp|ttclid)=([a-zA-Z0-9._-]{1,1024})$/.exec(part.trim());
    if (match?.[1] === "_ttp") user.ttp = match[2];
    if (match?.[1] === "ttclid") user.ttclid = match[2];
  }
  return user;
}

type TikTokLead = {
  eventId: string;
  eventTime: number;
  pageUrl: string;
  clientIp: string;
  userAgent: string | null;
  cookieHeader: string | null;
};

// Server only. Keep inquiry fields and raw API responses out of the payload and logs.
export async function sendTikTokLead(input: TikTokLead) {
  if (!isMetaMeasurementEnabled(process.env.NEXT_PUBLIC_ANALYTICS_ENABLED, process.env.VERCEL_ENV)) return;
  const pixelId = resolveTikTokPixelId(process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ID);
  const token = process.env.TIKTOK_EVENTS_API_ACCESS_TOKEN?.trim();
  if (!pixelId || !token || !isMetaEventId(input.eventId)) return;

  try {
    const url = new URL(input.pageUrl);
    if (!inquiryPages.has(splitLocale(url.pathname).path)) return;
    const response = await fetch("https://business-api.tiktok.com/open_api/v1.3/event/track/", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(4000),
      headers: { "Content-Type": "application/json", "Access-Token": token },
      body: JSON.stringify({
        event_source: "web",
        event_source_id: pixelId,
        data: [{
          event: "Lead",
          event_id: input.eventId.trim(),
          event_time: input.eventTime,
          page: { url: url.origin + url.pathname },
          user: {
            ip: technicalIp(input.clientIp),
            user_agent: technicalUserAgent(input.userAgent ?? undefined),
            ...tikTokCookies(input.cookieHeader),
          },
        }],
      }),
    });
    const result = await response.json() as { code?: unknown };
    if (!response.ok || result.code !== 0) {
      console.error("TikTok Events API Lead rejected", {
        status: response.status,
        code: typeof result.code === "number" ? result.code : undefined,
      });
    }
  } catch {
    console.error("TikTok Events API Lead delivery failed");
  }
}
