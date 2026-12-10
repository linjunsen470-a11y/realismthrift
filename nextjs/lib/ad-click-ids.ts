import { savedMeasurementChoice, type MeasurementChoice } from "./google-consent";
import { captureMetaFbc, isMetaMeasurementEnabled } from "./meta-pixel";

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
 * Picks the newest timestamp per cookie and avoids mixing two different click timestamps.
 */
export function parseGoogleGclCookies(cookieHeader: string | null): Pick<GoogleClickIds, "gclid" | "gbraid"> {
  const candidates: Partial<Record<"gclid" | "gbraid", { value: string; timestamp: number }>> = {};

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
    const value = match[2];
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0) continue;
    const existing = candidates[field];
    if (!existing || timestamp > existing.timestamp) {
      candidates[field] = { value, timestamp };
    }
  }

  if (candidates.gclid && candidates.gbraid) {
    if (candidates.gclid.timestamp > candidates.gbraid.timestamp) {
      return { gclid: candidates.gclid.value };
    }
    if (candidates.gbraid.timestamp > candidates.gclid.timestamp) {
      return { gbraid: candidates.gbraid.value };
    }
    return { gclid: candidates.gclid.value, gbraid: candidates.gbraid.value };
  }

  const result: Pick<GoogleClickIds, "gclid" | "gbraid"> = {};
  if (candidates.gclid) result.gclid = candidates.gclid.value;
  if (candidates.gbraid) result.gbraid = candidates.gbraid.value;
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

function sanitizeGoogleClickIds(candidate: unknown): GoogleClickIds {
  if (!candidate || typeof candidate !== "object") return {};
  const record = candidate as Record<string, unknown>;
  const result: GoogleClickIds = {};
  for (const key of GOOGLE_CLICK_ID_KEYS) {
    const validated = validateGoogleClickId(record[key]);
    if (validated) result[key] = validated;
  }
  return result;
}

function readStoredGoogleClickIds(allowSessionStorage: boolean): GoogleClickIds {
  if (typeof window !== "undefined") {
    const inMemory = sanitizeGoogleClickIds(window.__rtGoogleClickIds);
    if (Object.keys(inMemory).length > 0) return inMemory;
  }
  if (!allowSessionStorage) return {};
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (raw) return sanitizeGoogleClickIds(JSON.parse(raw));
  } catch {
    // Blocked or malformed storage must not affect navigation or inquiry submission.
  }
  return {};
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
 * Captures one coherent Google ad click group (gclid, gbraid, wbraid).
 * - A new landing URL with any Google click ID replaces the entire prior click group so two
 *   separate ad clicks are never mixed together.
 * - Explicit "denied" clears memory and sessionStorage and returns {}.
 * - Writes to sessionStorage only after explicit "granted" consent so default-denied regions
 *   (EEA/UK/CH) never touch browser storage prior to opt-in; in-memory state still preserves
 *   SPA navigation until the server evaluates effective regional consent.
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

  const fromUrl = readUniqueGoogleClickParams(
    options?.search ?? (typeof window !== "undefined" ? window.location.search : ""),
  );

  let next: GoogleClickIds;
  if (Object.keys(fromUrl).length > 0) {
    // Atomic replacement: a new ad click supersedes any earlier click IDs.
    next = fromUrl;
  } else {
    const stored = typeof window !== "undefined"
      ? readStoredGoogleClickIds(consentChoice === "granted")
      : {};
    if (Object.keys(stored).length > 0) {
      next = stored;
    } else {
      let cookieString = options?.cookie ?? "";
      if (options?.cookie === undefined && typeof document !== "undefined") {
        try {
          cookieString = document.cookie;
        } catch {
          cookieString = "";
        }
      }
      next = parseGoogleGclCookies(cookieString);
    }
  }

  if (typeof window !== "undefined") {
    if (Object.keys(next).length > 0) {
      window.__rtGoogleClickIds = next;
      if (consentChoice === "granted") {
        try {
          sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Keep the in-memory fallback when sessionStorage is blocked.
        }
      }
    }
  }

  return next;
}

export function captureInquiryAdClickIds() {
  if (!isMetaMeasurementEnabled(process.env.NEXT_PUBLIC_ANALYTICS_ENABLED, process.env.NEXT_PUBLIC_META_ENVIRONMENT)) return {};

  const googleMeasurementChoice = savedMeasurementChoice();
  return {
    googleMeasurementChoice,
    ...captureGoogleClickIds({ consentChoice: googleMeasurementChoice }),
    metaFbc: captureMetaFbc(),
  };
}

/**
 * Server-side allowlisted extraction of ad click IDs for inquiry persistence.
 * Honors effective Google measurement consent (declined or unconsented EEA/UK/CH visitors
 * never have Google click IDs stored from either the request body or stale _gcl_* cookies).
 * Replaces Google click IDs atomically: when the request carries a current click group,
 * stale _gcl_* cookies from earlier clicks are never merged into it.
 */
export function extractInquiryAdClickIds(
  body: unknown,
  cookieHeader: string | null,
  resolvedFbc?: unknown,
  options: { googleConsentGranted: boolean } = { googleConsentGranted: false },
): InquiryAdClickIds {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const result: InquiryAdClickIds = {};

  if (options.googleConsentGranted) {
    const bodyGoogle = sanitizeGoogleClickIds(record);
    const resolvedGoogle: GoogleClickIds = Object.keys(bodyGoogle).length > 0
      ? bodyGoogle
      : parseGoogleGclCookies(cookieHeader);
    if (resolvedGoogle.gclid) result.gclid = resolvedGoogle.gclid;
    if (resolvedGoogle.gbraid) result.gbraid = resolvedGoogle.gbraid;
    if (resolvedGoogle.wbraid) result.wbraid = resolvedGoogle.wbraid;
  }

  const fbc = validateFbc(resolvedFbc);
  const fbclid = validateFbclid(record.fbclid) ?? extractFbclidFromFbc(fbc);
  if (fbclid) result.fbclid = fbclid;
  if (fbc) result.fbc = fbc;
  return result;
}
