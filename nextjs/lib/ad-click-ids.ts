import { savedMeasurementChoice, type MeasurementChoice } from "./google-consent";

export type GoogleClickIds = {
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
};

export type InquiryAdClickIds = GoogleClickIds & {
  fbclid?: string;
  fbc?: string;
};

const GOOGLE_CLICK_ID_KEYS = ["gclid", "gbraid", "wbraid"] as const;
const GOOGLE_CLICK_ID_PATTERN = /^[A-Za-z0-9_-]{1,1024}$/;
const FBCLID_PATTERN = /^[A-Za-z0-9_-]{1,1000}$/;
const FBC_VALUE_PATTERN = /^fb\.\d+\.\d{13}\.[A-Za-z0-9_.-]+$/;
const FBC_CAPTURE_PATTERN = /^fb\.\d+\.(\d{13})\.([A-Za-z0-9_-]{1,1000})(?:\.[A-Za-z0-9_-]+)?$/;
const GCL_COOKIE_PATTERN = /^GCL\.(\d{9,13})\.([A-Za-z0-9_-]{1,1024})$/;
const SESSION_STORAGE_KEY = "rt-google-click-ids";

export function validateGoogleClickId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return GOOGLE_CLICK_ID_PATTERN.test(trimmed) ? trimmed : undefined;
}

export function validateFbclid(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return FBCLID_PATTERN.test(trimmed) ? trimmed : undefined;
}

export function validateFbc(value: unknown, nowMs = Date.now()): string | undefined {
  if (typeof value !== "string" || !value || value.length > 1200) return undefined;
  if (!FBC_VALUE_PATTERN.test(value)) return undefined;
  const timestamp = Number(value.split(".")[2]);
  if (timestamp <= 0 || timestamp > nowMs + 300_000) return undefined;
  return value;
}

export function extractFbclidFromFbc(value: unknown, nowMs = Date.now()): string | undefined {
  if (typeof value !== "string" || value.length > 1200) return undefined;
  const match = FBC_CAPTURE_PATTERN.exec(value);
  if (!match) return undefined;
  const timestamp = Number(match[1]);
  if (timestamp <= 0 || timestamp > nowMs + 300_000) return undefined;
  return match[2];
}

/**
 * Extracts validated gclid / gbraid from Google's first-party _gcl_aw and _gcl_gb cookies.
 * Chooses the newest valid timestamp when duplicate cookies exist.
 */
export function parseGoogleGclCookies(cookieHeader: string | null): Pick<GoogleClickIds, "gclid" | "gbraid"> {
  const result: Pick<GoogleClickIds, "gclid" | "gbraid"> = {};
  const timestamps: Partial<Record<"gclid" | "gbraid", number>> = {};

  for (const part of (cookieHeader ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    const field = name === "_gcl_aw" ? "gclid" : name === "_gcl_gb" ? "gbraid" : null;
    if (!field) continue;
    const rawValue = part.slice(separator + 1).trim();
    const match = GCL_COOKIE_PATTERN.exec(rawValue);
    if (!match) continue;
    const timestamp = Number(match[1]);
    const clickId = match[2];
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0) continue;
    if (timestamps[field] === undefined || timestamp > timestamps[field]) {
      timestamps[field] = timestamp;
      result[field] = clickId;
    }
  }

  return result;
}

function readUniqueGoogleClickParams(search: string): GoogleClickIds {
  const params = new URLSearchParams(search);
  const result: GoogleClickIds = {};
  for (const key of GOOGLE_CLICK_ID_KEYS) {
    const values = params.getAll(key);
    if (values.length !== 1) continue;
    const validated = validateGoogleClickId(values[0]);
    if (validated) result[key] = validated;
  }
  return result;
}

function readStoredGoogleClickIds(): GoogleClickIds {
  const result: GoogleClickIds = {};
  const assignFrom = (candidate: unknown) => {
    if (!candidate || typeof candidate !== "object") return;
    const record = candidate as Record<string, unknown>;
    for (const key of GOOGLE_CLICK_ID_KEYS) {
      const validated = validateGoogleClickId(record[key]);
      if (validated) result[key] = validated;
    }
  };
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (raw) assignFrom(JSON.parse(raw));
  } catch {
    // Blocked or malformed storage must not affect navigation or inquiry submission.
  }
  if (typeof window !== "undefined") {
    assignFrom(window.__rtGoogleClickIds);
  }
  return result;
}

export function clearGoogleClickIds(): void {
  if (typeof window !== "undefined") {
    window.__rtGoogleClickIds = undefined;
  }
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore restricted storage.
  }
}

/**
 * Captures Google ad click IDs (gclid, gbraid, wbraid) from the landing URL, session storage,
 * and Google's first-party _gcl_aw / _gcl_gb cookies so they survive page navigation to the form.
 * Respects an explicit "denied" measurement choice by clearing and withholding Google click IDs.
 */
export function captureGoogleClickIds(options?: {
  search?: string;
  cookie?: string;
  consentChoice?: MeasurementChoice | null;
}): GoogleClickIds {
  if (typeof window === "undefined" && !options) return {};

  const consentChoice = options && "consentChoice" in options
    ? options.consentChoice
    : savedMeasurementChoice();

  if (consentChoice === "denied") {
    clearGoogleClickIds();
    return {};
  }

  const stored = typeof window !== "undefined" ? readStoredGoogleClickIds() : {};
  const fromUrl = readUniqueGoogleClickParams(
    options?.search ?? (typeof window !== "undefined" ? window.location.search : ""),
  );
  let cookieString = options?.cookie ?? "";
  if (options?.cookie === undefined && typeof document !== "undefined") {
    try {
      cookieString = document.cookie;
    } catch {
      cookieString = "";
    }
  }
  const fromCookies = parseGoogleGclCookies(cookieString);

  const merged: GoogleClickIds = {};
  for (const key of GOOGLE_CLICK_ID_KEYS) {
    const value = fromUrl[key] ?? stored[key] ?? (key === "gclid" || key === "gbraid" ? fromCookies[key] : undefined);
    if (value) merged[key] = value;
  }

  if (typeof window !== "undefined" && Object.keys(merged).length > 0) {
    window.__rtGoogleClickIds = merged;
    try {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Keep the in-memory fallback when sessionStorage is blocked.
    }
  }

  return merged;
}

/**
 * Server-side allowlisted extraction of ad click IDs for inquiry persistence.
 * Never throws or blocks an inquiry on malformed optional metadata.
 */
export function extractInquiryAdClickIds(
  body: unknown,
  cookieHeader: string | null,
  resolvedFbc?: unknown,
): InquiryAdClickIds {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const gclCookies = parseGoogleGclCookies(cookieHeader);
  const fbc = validateFbc(resolvedFbc);

  const gclid = validateGoogleClickId(record.gclid) ?? gclCookies.gclid;
  const gbraid = validateGoogleClickId(record.gbraid) ?? gclCookies.gbraid;
  const wbraid = validateGoogleClickId(record.wbraid);
  const fbclid = validateFbclid(record.fbclid) ?? extractFbclidFromFbc(fbc);

  const result: InquiryAdClickIds = {};
  if (gclid) result.gclid = gclid;
  if (gbraid) result.gbraid = gbraid;
  if (wbraid) result.wbraid = wbraid;
  if (fbclid) result.fbclid = fbclid;
  if (fbc) result.fbc = fbc;
  return result;
}
