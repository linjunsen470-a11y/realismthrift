import { isMetaEventId } from "./meta-pixel";

/** Default public Google Ads destination; override with NEXT_PUBLIC_GOOGLE_ADS_ID. */
export const PRODUCTION_GOOGLE_ADS_ID = "AW-18518055702";

const GOOGLE_ADS_ID_PATTERN = /^AW-\d{6,20}$/;
const CONVERSION_LABEL_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type GoogleEnhancedUserData = {
  sha256_email_address?: string;
  sha256_phone_number?: string;
};

export function resolveGoogleAdsId(configured: string | undefined | null): string {
  const value = (configured ?? "").trim();
  if (!value) return PRODUCTION_GOOGLE_ADS_ID;
  return GOOGLE_ADS_ID_PATTERN.test(value) ? value : "";
}

/**
 * Returns a validated Google Ads conversion label, or "" when unconfigured/invalid.
 * Leaving NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL unset keeps the GA4 generate_lead import path
 * active without double-counting conversions.
 */
export function resolveGoogleAdsConversionLabel(configured: string | undefined | null): string {
  const value = (configured ?? "").trim();
  if (!value) return "";
  return CONVERSION_LABEL_PATTERN.test(value) ? value : "";
}

export function googleAdsLeadSendTo(adsId: string, conversionLabel: string): string | null {
  const resolvedId = resolveGoogleAdsId(adsId);
  const resolvedLabel = resolveGoogleAdsConversionLabel(conversionLabel);
  if (!resolvedId || !resolvedLabel) return null;
  return `${resolvedId}/${resolvedLabel}`;
}

/**
 * Normalizes an email address per Google Ads Enhanced Conversions rules:
 * trim, lowercase, and strip dots/plus-aliases from the local part for gmail.com / googlemail.com.
 */
export function normalizeGoogleEnhancedEmail(email: string): string | undefined {
  const trimmed = email.trim().toLowerCase();
  if (!trimmed || /\s/.test(trimmed)) return undefined;
  const parts = trimmed.split("@");
  if (parts.length !== 2) return undefined;
  let [local, domain] = parts;
  if (!local || !domain || !domain.includes(".")) return undefined;
  if (domain === "gmail.com" || domain === "googlemail.com") {
    const plusIndex = local.indexOf("+");
    if (plusIndex !== -1) local = local.slice(0, plusIndex);
    local = local.replace(/\./g, "");
    if (!local) return undefined;
  }
  return `${local}@${domain}`;
}

/**
 * Normalizes an explicit international phone number into E.164 format (+[country][digits])
 * per Google Ads Enhanced Conversions rules.
 * Never infers a country code or blocks an inquiry.
 */
export function normalizeGoogleEnhancedPhone(value: string): string | undefined {
  const input = value.trim().replace(/[٠-٩۰-۹]/g, (digit) =>
    String(digit.charCodeAt(0) - (digit <= "٩" ? 0x0660 : 0x06f0)),
  );
  if (input.length > 64 || !/^(?:\+|00)[0-9\s().-]+$/.test(input)) return undefined;
  const international = input.startsWith("00") ? `+${input.slice(2)}` : input;
  const compact = international.replace(/[\s().-]+/g, "");
  // ITU-T E.164 allows up to 15 digits after the leading plus; require at least 7 digits.
  if (!/^\+[1-9]\d{6,14}$/.test(compact)) return undefined;
  return compact;
}

async function sha256Hex(value: string): Promise<string | undefined> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return undefined;
  try {
    const encoded = new TextEncoder().encode(value);
    const digest = await subtle.digest("SHA-256", encoded);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}

/**
 * Builds pre-hashed Enhanced Conversions user_data without placing plaintext PII in dataLayer.
 */
export async function buildGoogleEnhancedUserData(input: {
  email?: string;
  whatsapp?: string;
}): Promise<GoogleEnhancedUserData | undefined> {
  const normalizedEmail = input.email ? normalizeGoogleEnhancedEmail(input.email) : undefined;
  const normalizedPhone = input.whatsapp ? normalizeGoogleEnhancedPhone(input.whatsapp) : undefined;
  const [sha256_email_address, sha256_phone_number] = await Promise.all([
    normalizedEmail ? sha256Hex(normalizedEmail) : Promise.resolve(undefined),
    normalizedPhone ? sha256Hex(normalizedPhone) : Promise.resolve(undefined),
  ]);
  const userData: GoogleEnhancedUserData = {};
  if (sha256_email_address) userData.sha256_email_address = sha256_email_address;
  if (sha256_phone_number) userData.sha256_phone_number = sha256_phone_number;
  return Object.keys(userData).length > 0 ? userData : undefined;
}

/**
 * Sends a native Google Ads Lead conversion with optional pre-hashed Enhanced Conversions data.
 * Clears user_data immediately after queueing the conversion so subsequent GA4 events do not inherit it.
 */
export async function recordGoogleAdsLeadConversion(options: {
  gtag: (...args: unknown[]) => void;
  adsId: string;
  conversionLabel: string;
  eventId?: string;
  email?: string;
  whatsapp?: string;
  allowUserData: boolean;
}): Promise<boolean> {
  const sendTo = googleAdsLeadSendTo(options.adsId, options.conversionLabel);
  if (!sendTo) return false;

  const userData = options.allowUserData
    ? await buildGoogleEnhancedUserData({ email: options.email, whatsapp: options.whatsapp })
    : undefined;

  if (userData) {
    options.gtag("set", "user_data", userData);
  }

  const transactionId = options.eventId?.trim();
  options.gtag("event", "conversion", {
    send_to: sendTo,
    ...(transactionId && isMetaEventId(transactionId) ? { transaction_id: transactionId } : {}),
  });

  if (userData) {
    options.gtag("set", "user_data", {});
  }

  return true;
}
