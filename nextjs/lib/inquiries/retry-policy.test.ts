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

/**
 * Directly parses and evaluates the actual `where (...)` SQL branches from the
 * Supabase cron migration against in-memory rows so any SQL edit is exercised
 * directly without a parallel TypeScript copy drifting out of sync.
 */
function compileMigrationWakeupPredicate(existsClause: string) {
  const whereMatch = existsClause.match(/where \((.*)\)$/);
  expect(whereMatch, `Unexpected exists clause shape: ${existsClause}`).not.toBeNull();
  const branches = whereMatch![1]
    .split(/\s+or\s+/)
    .map((branch) => branch.trim().replace(/^\(\s*/, "").replace(/\s*\)$/, ""))
    .map((branch) => branch.split(/\s+and\s+/).map((atom) => atom.trim()));

  const evaluateAtom = (atom: string, job: CronJobRow, now: number): boolean => {
    const inMatch = atom.match(/^j\.status in \(([^)]+)\)$/);
    if (inMatch) {
      const allowed = inMatch[1].split(",").map((v) => v.trim().replace(/^'|'$/g, ""));
      return allowed.includes(job.status);
    }
    const eqMatch = atom.match(/^j\.status = '([^']+)'$/);
    if (eqMatch) return job.status === eqMatch[1];

    const attemptMatch = atom.match(/^j\.attempt_count (<=|<) (\d+)$/);
    if (attemptMatch) {
      const limit = Number(attemptMatch[2]);
      return attemptMatch[1] === "<" ? job.attemptCount < limit : job.attemptCount <= limit;
    }

    if (atom === "j.next_attempt_at <= now()") return job.nextAttemptAt <= now;
    if (atom === "j.locked_until <= now()") return job.lockedUntil !== null && job.lockedUntil <= now;
    if (atom === "j.locked_until < now()") return job.lockedUntil !== null && job.lockedUntil < now;

    const createdMatch = atom.match(/^j\.created_at (>=|<) now\(\) - interval '(\d+) hours'$/);
    if (createdMatch) {
      const cutoff = now - Number(createdMatch[2]) * 60 * 60 * 1000;
      return createdMatch[1] === ">=" ? job.createdAt >= cutoff : job.createdAt < cutoff;
    }

    if (atom === "j.resend_email_id is null") return job.resendEmailId === null;

    throw new Error(`Unrecognized SQL predicate atom in migration: ${atom}`);
  };

  return (job: CronJobRow, now: number) =>
    branches.some((atoms) => atoms.every((atom) => evaluateAtom(atom, job, now)));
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

  it("keeps Supabase retry cron migration and README SQL in sync and evaluates the actual SQL predicate", () => {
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

    const wakesWorker = compileMigrationWakeupPredicate(migrationClause);
    const now = Date.UTC(2026, 11, 5, 12, 0, 0);
    const hour = 60 * 60 * 1000;

    // Due queued job within 23h window wakes worker.
    expect(wakesWorker({
      status: "queued",
      attemptCount: 0,
      nextAttemptAt: now - 1_000,
      lockedUntil: null,
      createdAt: now - hour,
      resendEmailId: null,
    }, now)).toBe(true);

    // Future scheduled retry within 23h stays idle.
    expect(wakesWorker({
      status: "failed",
      attemptCount: 2,
      nextAttemptAt: now + 10 * 60_000,
      lockedUntil: null,
      createdAt: now - hour,
      resendEmailId: null,
    }, now)).toBe(false);

    // Expired-only queued job (>23h old) must wake worker for dead-letter transition.
    expect(wakesWorker({
      status: "queued",
      attemptCount: 0,
      nextAttemptAt: now + hour,
      lockedUntil: null,
      createdAt: now - 24 * hour,
      resendEmailId: null,
    }, now)).toBe(true);

    // Expired-only processing job with expired lease (>23h old) must wake worker.
    expect(wakesWorker({
      status: "processing",
      attemptCount: 1,
      nextAttemptAt: now - 2 * hour,
      lockedUntil: now - 60_000,
      createdAt: now - 24 * hour,
      resendEmailId: null,
    }, now)).toBe(true);

    // Active processing lock must stay idle both inside and outside the 23h window.
    expect(wakesWorker({
      status: "processing",
      attemptCount: 1,
      nextAttemptAt: now - 60_000,
      lockedUntil: now + 60_000,
      createdAt: now - hour,
      resendEmailId: null,
    }, now)).toBe(false);

    expect(wakesWorker({
      status: "processing",
      attemptCount: 1,
      nextAttemptAt: now - 2 * hour,
      lockedUntil: now + 60_000,
      createdAt: now - 24 * hour,
      resendEmailId: null,
    }, now)).toBe(false);

    // Already accepted/expired jobs with a Resend ID or terminal status stay idle.
    expect(wakesWorker({
      status: "queued",
      attemptCount: 1,
      nextAttemptAt: now - hour,
      lockedUntil: null,
      createdAt: now - 24 * hour,
      resendEmailId: "re_123",
    }, now)).toBe(false);

    expect(wakesWorker({
      status: "dead",
      attemptCount: 5,
      nextAttemptAt: now - hour,
      lockedUntil: null,
      createdAt: now - 24 * hour,
      resendEmailId: null,
    }, now)).toBe(false);
  });
});
