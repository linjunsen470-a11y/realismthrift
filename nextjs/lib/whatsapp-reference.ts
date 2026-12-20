import { validateFbclid, validateGoogleClickId } from "./ad-click-ids";

export const placements = ["floating", "inquiry_error", "inquiry_form", "footer", "header", "page_content"] as const;
export type Placement = typeof placements[number];

const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const fields = ["utm_source", "utm_medium", "utm_campaign", "utm_id", "utm_term", "utm_content",
  "gad_campaignid", "gclid", "gbraid", "wbraid", "fbclid"] as const;

function label(value: unknown, key: string) {
  if (typeof value !== "string") return;
  if (key === "fbclid") return validateFbclid(value);
  if (["gclid", "gbraid", "wbraid"].includes(key)) return validateGoogleClickId(value);
  if (key === "gad_campaignid" || key === "utm_id") return /^\d{1,20}$/.test(value) ? value : undefined;
  if (/^[\p{L}\p{N}][\p{L}\p{N} _|.-]{0,99}$/u.test(value) && !/\d{7}/.test(value)) return value;
}

export function pagePath(value: unknown) {
  return typeof value === "string" && /^\/[a-zA-Z0-9_/-]{0,180}$/.test(value)
    && !value.includes("//") && !/\d{7}/.test(value) ? value : null;
}

export function landing(url: URL) {
  const tags: Partial<Record<typeof fields[number], string>> = {};
  let tagged = false;
  for (const key of fields) {
    const values = url.searchParams.getAll(key);
    if (values.length) tagged = true;
    const value = values.length === 1 ? label(values[0], key) : undefined;
    if (value) tags[key] = value;
  }
  return { landing_path: pagePath(url.pathname), tags, tagged };
}

export function channel(tags: Record<string, string | undefined>) {
  if (tags.gclid || tags.gbraid || tags.wbraid || tags.gad_campaignid) return "GAD";
  const source = tags.utm_source?.toLowerCase();
  if (source === "google" && /^(cpc|paid|ppc|paid_search)$/i.test(tags.utm_medium ?? "")) return "GAD";
  if (source && /^(facebook|fb|instagram|ig|meta)$/.test(source)) return "META";
  if (!source && tags.fbclid) return "META";
  return "WEB";
}

export function clickRow(input: Record<string, unknown>) {
  const { reference, placement } = input;
  if (typeof reference !== "string" || !/^(GAD|META|WEB)-[2-9A-HJ-NP-Z]{12}$/.test(reference)
    || !placements.some(item => item === placement)) return null;
  const tags: Record<string, string> = {};
  for (const key of fields) {
    const value = label(input[key], key);
    if (value) tags[key] = value;
  }
  if (!reference.startsWith(channel(tags) + "-")) return null;
  const source = channel(tags) === "GAD"
    ? "google_ads" : tags.utm_source || (tags.fbclid ? "meta" : "unknown");
  return {
    reference, placement, source, ...tags,
    landing_path: pagePath(input.landing_path),
    page_path: pagePath(input.page_path),
  };
}

export function salesLink(url: URL, greeting: string, tags: ReturnType<typeof landing>["tags"]) {
  if (url.origin !== "https://wa.me" || url.pathname !== "/8617279444062" || url.username || url.password) return;
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const reference = channel(tags) + "-" + Array.from(bytes, byte => alphabet[byte % 32]).join("");
  const target = new URL(url.href);
  const text = target.searchParams.get("text")?.trim() || greeting;
  target.searchParams.set("text", text + "\n\nRef: " + reference);
  return { reference, href: target.href };
}
