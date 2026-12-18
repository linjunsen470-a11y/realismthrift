import { randomUUID } from "node:crypto";
import { after, NextResponse } from "next/server";
import { InquiryConfigurationError } from "@/lib/inquiries/clients";
import { getInquiryEmailSettings } from "@/lib/inquiries/config";
import { processPendingEmailJobs } from "@/lib/inquiries/email-jobs";
import { createInquiry, InquiryStorageError, saveInquiryClickIds } from "@/lib/inquiries/repository";
import { validateInquiryPayload } from "@/lib/inquiries/validation";
import { extractInquiryAdClickIds } from "@/lib/ad-click-ids";
import { isGoogleMeasurementGranted, parseMeasurementChoice } from "@/lib/google-consent";
import { hashMetaEmail, hashMetaPhone, metaCapiCookies, sendMetaCapiLead, type MetaCapiLeadResult } from "@/lib/meta-capi";
import { finishMetaCapiLog, recordMetaCapiSkip, startMetaCapiLog } from "@/lib/meta-capi-log";
import { isMetaMeasurementEnabled } from "@/lib/meta-pixel";
import { sendTikTokLead } from "@/lib/tiktok-events";

export const preferredRegion = "sin1";

const MAX_REQUESTS_PER_WINDOW = 5;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const PRODUCTION_SITE_ORIGIN = "https://www.realismthrift.com";

type ApiErrorCode =
  | "validation_error"
  | "rate_limited"
  | "storage_failed"
  | "config_error";

type RateLimitStore = Map<string, number[]>;

const globalRateLimitState = globalThis as typeof globalThis & {
  __inquiryRateLimitStore?: RateLimitStore;
};

const rateLimitStore = globalRateLimitState.__inquiryRateLimitStore ?? new Map<string, number[]>();
globalRateLimitState.__inquiryRateLimitStore ??= rateLimitStore;

function jsonError(code: ApiErrorCode, message: string, status: number) {
  return NextResponse.json({ ok: false, code, message }, { status });
}

function getClientIp(request: Request) {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    return forwardedFor.split(",")[0]?.trim() || "unknown";
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

function getConfiguredAppOrigin() {
  const appUrl = process.env.APP_URL;
  if (!appUrl || appUrl === "MY_APP_URL") {
    return null;
  }

  try {
    return new URL(appUrl).origin;
  } catch {
    return null;
  }
}

function getRequestOrigin(request: Request) {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host")?.trim();
  if (!host) {
    return null;
  }

  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwardedProto || new URL(request.url).protocol.replace(":", "");
  return `${protocol}://${host}`;
}

function getSourceOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    return origin;
  }

  const referer = request.headers.get("referer");
  if (!referer) {
    return null;
  }

  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

function isAllowedRequestOrigin(request: Request) {
  const sourceOrigin = getSourceOrigin(request);
  if (!sourceOrigin) {
    return process.env.NODE_ENV !== "production";
  }

  const allowedOrigins = new Set(
    [PRODUCTION_SITE_ORIGIN, getRequestOrigin(request), getConfiguredAppOrigin()].filter(
      (origin): origin is string => Boolean(origin),
    ),
  );

  return allowedOrigins.has(sourceOrigin);
}

function measurementPageUrl(sourcePath: string): string | undefined {
  const origin = getConfiguredAppOrigin() ?? PRODUCTION_SITE_ORIGIN;
  if (!sourcePath.startsWith("/") || sourcePath.startsWith("//")) return undefined;
  try {
    const url = new URL(sourcePath, origin);
    url.search = "";
    url.hash = "";
    if (url.origin !== origin) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function reportMetaCapiResult(result: MetaCapiLeadResult) {
  if (result.status === "sent") {
    console.info("Meta CAPI Lead sent");
    return;
  }
  if (result.status === "skipped") {
    if (result.reason === "disabled") return;
    console.error("Meta CAPI Lead skipped", { errorName: result.reason });
    return;
  }
  console.error("Meta CAPI Lead failed", {
    errorName: result.errorName,
    ...(result.httpStatus !== undefined ? { status: result.httpStatus } : {}),
    ...(result.errorCode !== undefined ? { code: result.errorCode } : {}),
    ...(result.traceId !== undefined ? { traceId: result.traceId } : {}),
  });
}

async function persistMetaCapiLog(write: () => Promise<boolean>) {
  try {
    await write();
  } catch {
    // Defense in depth: an unexpected logger exception must not affect an accepted inquiry.
    console.error("Meta CAPI log storage failed", { errorName: "UnknownError" });
  }
}

async function persistInquiryClickIds(write: () => Promise<boolean>) {
  try {
    await write();
  } catch {
    // Defense in depth: optional attribution metadata must not affect an accepted inquiry.
    console.error("Inquiry ad click ID persistence failed", {
      storageOperation: "save_click_ids",
      errorName: "UnknownError",
    });
  }
}

function isRateLimited(clientIp: string) {
  const now = Date.now();
  for (const [ip, timestamps] of rateLimitStore) {
    if (!timestamps.some(timestamp => now - timestamp < RATE_LIMIT_WINDOW_MS)) rateLimitStore.delete(ip);
  }
  const attempts = rateLimitStore.get(clientIp) ?? [];
  const recentAttempts = attempts.filter((timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS);

  if (recentAttempts.length >= MAX_REQUESTS_PER_WINDOW) {
    rateLimitStore.set(clientIp, recentAttempts);
    return true;
  }

  recentAttempts.push(now);
  rateLimitStore.set(clientIp, recentAttempts);
  return false;
}

export async function POST(request: Request) {
  // Preview currently shares production credentials; never create real inquiries there.
  if (process.env.VERCEL_ENV === "preview") {
    return jsonError("config_error", "Inquiry service is temporarily unavailable.", 503);
  }

  if (!isAllowedRequestOrigin(request)) {
    return jsonError("validation_error", "Invalid request origin.", 403);
  }

  const clientIp = getClientIp(request);
  if (isRateLimited(clientIp)) {
    return jsonError(
      "rate_limited",
      "Too many inquiries were submitted from this connection. Please wait a few minutes and try again.",
      429,
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("validation_error", "Invalid request payload.", 400);
  }

  const parsed = validateInquiryPayload(body);
  if (!parsed.data) {
    return jsonError("validation_error", parsed.error, 400);
  }

  let inquiryId: string;
  let created: boolean;
  try {
    const settings = getInquiryEmailSettings();
    const inquiry = await createInquiry(parsed.data, settings);
    inquiryId = inquiry.id;
    created = inquiry.created;
  } catch (error) {
    if (error instanceof InquiryConfigurationError) {
      console.error("Inquiry service configuration error", { errorName: error.name });
      return jsonError(
        "config_error",
        "Inquiry service is temporarily unavailable. Please contact us via WhatsApp or email directly.",
        500,
      );
    }

    console.error("Inquiry persistence failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      storageError: error instanceof InquiryStorageError,
      storageOperation: error instanceof InquiryStorageError ? error.operation : undefined,
      providerCode: error instanceof InquiryStorageError ? error.providerCode : undefined,
    });
    return jsonError(
      "storage_failed",
      "We could not securely save your inquiry right now. Please try again or contact us via WhatsApp.",
      503,
    );
  }

  // The inquiry and email jobs are already durable. Slow email delivery must not
  // delay the success response that lets the browser record generate_lead.
  after(async () => {
    try {
      await processPendingEmailJobs({ inquiryId, limit: 2 });
    } catch (error) {
      // The scheduled retry worker will recover the persisted outbox jobs.
      console.error("Immediate inquiry email processing failed", {
        inquiryId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
  });

  // The submission key already persists across request retries and is validated as a UUID.
  const eventId = parsed.data.submissionId;
  const logContext = { id: randomUUID(), inquiryId, eventId, startedAt: new Date().toISOString() };
  if (!created) {
    await persistMetaCapiLog(() => recordMetaCapiSkip(logContext, "duplicate_submission"));
  } else {
    const measurementEnabled = isMetaMeasurementEnabled(process.env.NEXT_PUBLIC_ANALYTICS_ENABLED, process.env.VERCEL_ENV);
    const cookieHeader = measurementEnabled ? request.headers.get("cookie") : null;
    const pageUrl = measurementPageUrl(parsed.data.sourcePath);
    if (measurementEnabled && pageUrl && process.env.TIKTOK_EVENTS_API_ACCESS_TOKEN) {
      const eventTime = Math.floor(Date.now() / 1000);
      const userAgent = request.headers.get("user-agent");
      after(() => sendTikTokLead({ eventId, eventTime, pageUrl, clientIp, userAgent, cookieHeader }));
    }
    const requestRecord = body as Record<string, unknown>;
    const capiCookies = measurementEnabled ? metaCapiCookies(cookieHeader, requestRecord.metaFbc) : {};
    const adClickIds = measurementEnabled
      ? extractInquiryAdClickIds(body, cookieHeader, capiCookies.fbc, {
        googleConsentGranted: isGoogleMeasurementGranted(
          parseMeasurementChoice(requestRecord.googleMeasurementChoice),
          request.headers.get("x-vercel-ip-country"),
        ),
      })
      : {};
    await Promise.all([
      persistMetaCapiLog(() => startMetaCapiLog(logContext)),
      ...(Object.keys(adClickIds).length > 0
        ? [persistInquiryClickIds(() => saveInquiryClickIds(inquiryId, adClickIds))]
        : []),
    ]);
    const capiStarted = performance.now();
    let capiResult: MetaCapiLeadResult | null = null;
    try {
      capiResult = await sendMetaCapiLead({
        eventId,
        emailHash: hashMetaEmail(parsed.data.email),
        phoneHash: hashMetaPhone(parsed.data.whatsapp),
        productInterest: parsed.data.product,
        eventSourceUrl: pageUrl,
        clientIpAddress: clientIp === "unknown" ? undefined : clientIp,
        clientUserAgent: request.headers.get("user-agent") ?? undefined,
        // Read the optional measurement fallback separately; validation/storage ignores it.
        ...capiCookies,
      });
      reportMetaCapiResult(capiResult);
    } catch {
      console.error("Meta CAPI Lead failed", { errorName: "UnknownError" });
    } finally {
      const durationMs = Math.max(0, Math.round(performance.now() - capiStarted));
      await persistMetaCapiLog(() => finishMetaCapiLog(logContext, capiResult, durationMs));
    }
  }

  return NextResponse.json({
    ok: true,
    message: "Inquiry received. Our sales team aims to reply within 12 hours.",
    event_id: eventId,
  });
}
