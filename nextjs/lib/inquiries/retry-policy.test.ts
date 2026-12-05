import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyEmailError, getRetryDelayMinutes } from "./retry-policy";

type CronJobRow = {
  status: string;
  attemptCount: number;
  nextAttemptAt: number;
  lockedUntil: number | null;
  createdAt: number;
  resendEmailId: string | null;
};

function extractRetryExistsClause(sql: string) {
  const match = sql.match(/if exists\s*\(([\s\S]*?)\)\s*then/);
  expect(match, "Expected an `if exists (...) then` guard in retry cron SQL").not.toBeNull();
  return match![1].replace(/\s+/g, " ").trim();
}

function shouldWakeRetryWorker(job: CronJobRow, now: number) {
  const cutoff = now - 23 * 60 * 60 * 1000;
  const duePending =
    (job.status === "queued" || job.status === "failed") &&
    job.attemptCount < 5 &&
    job.nextAttemptAt <= now &&
    job.createdAt >= cutoff;
  const dueProcessing =
    job.status === "processing" &&
    job.attemptCount <= 5 &&
    job.lockedUntil !== null &&
    job.lockedUntil <= now &&
    job.createdAt >= cutoff;
  const expiredPending =
    (job.status === "queued" || job.status === "failed") &&
    job.createdAt < cutoff &&
    job.resendEmailId === null;
  const expiredProcessing =
    job.status === "processing" &&
    job.createdAt < cutoff &&
    job.lockedUntil !== null &&
    job.lockedUntil < now &&
    job.resendEmailId === null;
  return duePending || dueProcessing || expiredPending || expiredProcessing;
}

describe("inquiry email retry policy", () => {
  it("uses the planned retry schedule", () => {
    expect([1, 2, 3, 4, 5].map(getRetryDelayMinutes)).toEqual([5, 15, 60, 360, 360]);
  });

  it("retries rate limits and server errors", () => {
    expect(classifyEmailError({
      name: "rate_limit_exceeded",
      message: "Slow down",
      statusCode: 429,
    }).transient).toBe(true);

    expect(classifyEmailError({
      name: "internal_server_error",
      message: "Try again",
      statusCode: 500,
    }).transient).toBe(true);
  });

  it("does not retry permanent configuration errors", () => {
    expect(classifyEmailError({
      name: "invalid_api_key",
      message: "Invalid key",
      statusCode: 403,
    }).transient).toBe(false);

    expect(classifyEmailError(new Error("Missing runtime configuration")).transient).toBe(true);
    expect(classifyEmailError({
      name: "InquiryConfigurationError",
      message: "Missing RESEND_API_KEY",
    }).transient).toBe(false);
  });

  it("redacts email addresses from stored provider errors", () => {
    const failure = classifyEmailError({
      name: "validation_error",
      message: "buyer@example.com is invalid",
      statusCode: 422,
    });

    expect(failure.message).toBe("[email redacted] is invalid");
  });

  it("keeps Supabase retry cron migration and README SQL in sync with expired-job cleanup", () => {
    const migrationSql = readFileSync(
      new URL("../../supabase/migrations/20261205000000_skip_idle_inquiry_email_retries.sql", import.meta.url),
      "utf8",
    );
    const readmeSql = readFileSync(
      new URL("../../supabase/README.md", import.meta.url),
      "utf8",
    );
    const migrationClause = extractRetryExistsClause(migrationSql);
    const readmeClause = extractRetryExistsClause(readmeSql);

    expect(migrationClause).toBe(readmeClause);
    expect(migrationClause).toContain("j.created_at < now() - interval '23 hours' and j.resend_email_id is null");
    expect(migrationClause).toContain("j.locked_until < now() and j.resend_email_id is null");
  });

  it("wakes the retry worker for expired-only jobs while staying idle for active processing locks", () => {
    const now = Date.UTC(2026, 11, 5, 12, 0, 0);
    const hour = 60 * 60 * 1000;

    // Expired-only queued job (>23h old) must wake worker for dead-letter transition.
    expect(shouldWakeRetryWorker({
      status: "queued",
      attemptCount: 0,
      nextAttemptAt: now + hour,
      lockedUntil: null,
      createdAt: now - 24 * hour,
      resendEmailId: null,
    }, now)).toBe(true);

    // Expired-only processing job with expired lease (>23h old) must wake worker.
    expect(shouldWakeRetryWorker({
      status: "processing",
      attemptCount: 1,
      nextAttemptAt: now - 2 * hour,
      lockedUntil: now - 60_000,
      createdAt: now - 24 * hour,
      resendEmailId: null,
    }, now)).toBe(true);

    // Active processing lock must stay idle both inside and outside the 23h window.
    expect(shouldWakeRetryWorker({
      status: "processing",
      attemptCount: 1,
      nextAttemptAt: now - 60_000,
      lockedUntil: now + 60_000,
      createdAt: now - hour,
      resendEmailId: null,
    }, now)).toBe(false);

    expect(shouldWakeRetryWorker({
      status: "processing",
      attemptCount: 1,
      nextAttemptAt: now - 2 * hour,
      lockedUntil: now + 60_000,
      createdAt: now - 24 * hour,
      resendEmailId: null,
    }, now)).toBe(false);

    // Already accepted/expired jobs with a Resend ID or terminal status stay idle.
    expect(shouldWakeRetryWorker({
      status: "queued",
      attemptCount: 1,
      nextAttemptAt: now - hour,
      lockedUntil: null,
      createdAt: now - 24 * hour,
      resendEmailId: "re_123",
    }, now)).toBe(false);

    expect(shouldWakeRetryWorker({
      status: "dead",
      attemptCount: 5,
      nextAttemptAt: now - hour,
      lockedUntil: null,
      createdAt: now - 24 * hour,
      resendEmailId: null,
    }, now)).toBe(false);
  });
});
