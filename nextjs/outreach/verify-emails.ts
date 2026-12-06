import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAuthRetryFetch } from "../lib/inquiries/supabase-fetch";
import {
  checkReoonBalance,
  createReoonBulkTask,
  evaluateReoonResult,
  getReoonBulkTaskResult,
  isPlausibleEmailSyntax,
  normalizeEmail,
  ReoonError,
  totalReoonCredits,
  verifySingleEmailWithReoon,
  type ReoonSingleResult,
} from "./reoon";

type LeadRow = {
  id: number;
  email: string | null;
  draft_status: string | null;
  email_verification_status: string | null;
  email_verification_job_id: string | null;
};

type PollOutcome =
  | { state: "completed"; results: Map<string, ReoonSingleResult> }
  | { state: "pending"; taskStatus: string; progress?: number }
  | { state: "terminal_error"; taskStatus: string };

type VerifySummary = {
  mode: "verify_emails";
  dry_run: boolean;
  poll_only: boolean;
  whitelist_active: boolean;
  reoon_credits_available: number;
  resumed_tasks: number;
  resumed_completed: number;
  resumed_errored: number;
  stale_claim_rows: number;
  verified_today_before_run: number;
  local_syntax_invalid: number;
  rejected_or_missing_in_bulk: number;
  suppressed_invalid_leads: number;
  new_batch_candidates: number;
  claimed_for_submission: number;
  submitted_mode: "none" | "single_power" | "bulk";
  submitted_task_id: string | null;
  verified_counts: {
    valid: number;
    risky: number;
    invalid: number;
    unknown: number;
  };
  pending_after_run: number;
  stopped_reason: string;
};

const TERMINAL_TASK_ERRORS = new Set(["error", "failed", "file_not_found", "file_loading_error"]);
const BLOCKABLE_DRAFT_STATUSES = new Set(["not_started", "queued", "created", "failed"]);
const CLAIM_PREFIX = "claim:";

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid integer for ${name}`);
  }
  return parsed;
}

function parseWhitelist(): string[] {
  return (process.env.OUTREACH_TEST_RECIPIENTS || "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}

function createLeadsSupabaseClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL?.trim();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim() || "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  const apiKey = secretKey || serviceRoleKey;
  if (!url || !apiKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SECRET_KEY");
  }
  return createClient(url, apiKey, {
    global: {
      fetch: createSupabaseAuthRetryFetch(
        (...args) => globalThis.fetch(...args),
        undefined,
        secretKey && serviceRoleKey
          ? { origin: new URL(url).origin, secretKey, serviceRoleKey }
          : undefined,
      ),
    },
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function suppressInvalidLeadById(
  supabase: SupabaseClient,
  lead: Pick<LeadRow, "id" | "draft_status">,
  reason: string,
  taskId: string | null,
  detail: ReoonSingleResult | null,
  nowIso: string,
): Promise<void> {
  const canBlockDraft = !lead.draft_status || BLOCKABLE_DRAFT_STATUSES.has(lead.draft_status);
  const { error } = await supabase
    .from("rt_leads")
    .update({
      email_verification_status: "invalid",
      email_verification_provider: "reoon",
      email_verification_job_id: taskId,
      email_verification_reason: reason,
      email_verified_at: nowIso,
      ...(detail ? { email_verification_result: detail } : {}),
      do_not_contact: true,
      do_not_contact_reason: reason,
      do_not_contact_source: "reoon",
      do_not_contact_at: nowIso,
      outreach_status: "suppressed",
      ...(canBlockDraft ? { draft_status: "blocked" } : {}),
    })
    .eq("id", lead.id);

  if (error) {
    throw new Error(`supabase_suppress_lead_failed:${error.code || "unknown"}`);
  }
}

async function persistVerificationResultsForRows(
  supabase: SupabaseClient,
  targetRows: Pick<LeadRow, "id" | "email" | "draft_status">[],
  results: Map<string, ReoonSingleResult>,
  taskId: string | null,
  allowRoleAccount: boolean,
  summary: VerifySummary,
): Promise<void> {
  const nowIso = new Date().toISOString();

  for (const row of targetRows) {
    const normalized = row.email ? normalizeEmail(row.email) : "";
    const detail = normalized ? results.get(normalized) : undefined;

    if (!detail) {
      // Rejected by Reoon at submission (e.g. invalid syntax) or missing from completed bulk output.
      summary.rejected_or_missing_in_bulk += 1;
      summary.verified_counts.invalid += 1;
      summary.suppressed_invalid_leads += 1;
      await suppressInvalidLeadById(supabase, row, "reoon_rejected_or_missing", taskId, null, nowIso);
      continue;
    }

    const evaluated = evaluateReoonResult(detail, { allowRoleAccount });
    summary.verified_counts[evaluated.leadStatus] += 1;

    if (evaluated.suppress) {
      await suppressInvalidLeadById(supabase, row, evaluated.reason, taskId, detail, nowIso);
      summary.suppressed_invalid_leads += 1;
      continue;
    }

    const { error } = await supabase
      .from("rt_leads")
      .update({
        email_verification_status: evaluated.leadStatus,
        email_verification_provider: "reoon",
        email_verification_job_id: taskId,
        email_verification_reason: evaluated.rawStatus,
        email_verified_at: nowIso,
        email_verification_result: detail,
      })
      .eq("id", row.id);

    if (error) {
      throw new Error(`supabase_rt_leads_update_failed:${error.code || "unknown"}`);
    }
  }
}

async function markBulkTaskErrored(
  supabase: SupabaseClient,
  taskId: string,
  taskStatus: string,
): Promise<void> {
  const { error } = await supabase
    .from("rt_leads")
    .update({
      email_verification_status: "error",
      email_verification_reason: `reoon_task_${taskStatus}`,
    })
    .eq("email_verification_provider", "reoon")
    .eq("email_verification_job_id", taskId)
    .in("email_verification_status", ["queued", "processing"]);

  if (error) {
    throw new Error(`supabase_mark_task_error_failed:${error.code || "unknown"}`);
  }
}

async function pollBulkTaskUntilDone(
  apiKey: string,
  taskId: string,
  pollIntervalMs: number,
  deadlineAt: number,
  pollOnly: boolean,
): Promise<PollOutcome> {
  for (;;) {
    const res = await getReoonBulkTaskResult(apiKey, taskId);
    const status = (res.status || "").toLowerCase();
    if (status === "completed") {
      const map = new Map<string, ReoonSingleResult>();
      for (const [key, value] of Object.entries(res.results || {})) {
        const normalized = normalizeEmail(value?.email || key);
        if (normalized) {
          map.set(normalized, { ...value, email: normalized });
        }
      }
      return { state: "completed", results: map };
    }
    if (TERMINAL_TASK_ERRORS.has(status)) {
      return { state: "terminal_error", taskStatus: status };
    }
    if (pollOnly || Date.now() + pollIntervalMs >= deadlineAt) {
      return { state: "pending", taskStatus: status || "running", progress: res.progress_percentage };
    }
    await sleep(pollIntervalMs);
  }
}

async function fetchCandidates(
  supabase: SupabaseClient,
  batchSize: number,
  whitelist: string[],
): Promise<LeadRow[]> {
  if (whitelist.length > 0) {
    const { data, error } = await supabase
      .from("rt_leads")
      .select("id,email,draft_status,email_verification_status,email_verification_job_id")
      .eq("do_not_contact", false)
      .eq("email_verification_status", "not_checked")
      .in("email", whitelist)
      .order("id", { ascending: true })
      .limit(batchSize);
    if (error) throw new Error(`supabase_query_failed:${error.code || "unknown"}`);
    return (data || []) as LeadRow[];
  }

  // Strictly verify only untouched leads (not_checked + not_started + outreach not_started + not DNC),
  // prioritizing leads with personalized opening_line first. Use separate query expressions to avoid TS2589.
  const tiers: boolean[] = [true, false];
  const collected: LeadRow[] = [];
  const seenEmails = new Set<string>();

  for (const requireOpening of tiers) {
    if (collected.length >= batchSize) break;
    const remaining = batchSize - collected.length;
    const { data, error } = requireOpening
      ? await supabase
          .from("rt_leads")
          .select("id,email,draft_status,email_verification_status,email_verification_job_id")
          .eq("do_not_contact", false)
          .eq("email_verification_status", "not_checked")
          .eq("draft_status", "not_started")
          .eq("outreach_status", "not_started")
          .not("email", "is", null)
          .not("opening_line", "is", null)
          .order("id", { ascending: true })
          .limit(remaining * 2)
      : await supabase
          .from("rt_leads")
          .select("id,email,draft_status,email_verification_status,email_verification_job_id")
          .eq("do_not_contact", false)
          .eq("email_verification_status", "not_checked")
          .eq("draft_status", "not_started")
          .eq("outreach_status", "not_started")
          .not("email", "is", null)
          .order("id", { ascending: true })
          .limit(remaining * 2);

    if (error) throw new Error(`supabase_query_failed:${error.code || "unknown"}`);
    for (const row of (data || []) as LeadRow[]) {
      const normalized = row.email ? normalizeEmail(row.email) : "";
      if (!normalized || seenEmails.has(normalized)) continue;
      seenEmails.add(normalized);
      collected.push({ ...row, email: normalized });
      if (collected.length >= batchSize) break;
    }
  }

  return collected;
}

function startOfTodayShanghaiIso(now = new Date()): string {
  const shanghaiDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(`${shanghaiDate}T00:00:00+08:00`).toISOString();
}

async function countVerifiedTodayByReoon(supabase: SupabaseClient, sinceIso: string): Promise<number> {
  const { count, error } = await supabase
    .from("rt_leads")
    .select("id", { count: "exact", head: true })
    .eq("email_verification_provider", "reoon")
    .gte("email_verified_at", sinceIso);
  if (error) {
    throw new Error(`supabase_daily_count_failed:${error.code || "unknown"}`);
  }
  return count ?? 0;
}

/**
 * Atomically claim candidate leads in Supabase BEFORE calling Reoon so duplicate Cloud Scheduler
 * triggers (at-least-once delivery) or partial failures cannot submit the same batch twice.
 */
async function atomicClaimLeadsForReoon(
  supabase: SupabaseClient,
  candidates: LeadRow[],
  claimToken: string,
  whitelistActive: boolean,
): Promise<LeadRow[]> {
  const claimed: LeadRow[] = [];
  for (let i = 0; i < candidates.length; i += 500) {
    const ids = candidates.slice(i, i + 500).map((c) => c.id);
    const { data, error } = whitelistActive
      ? await supabase
          .from("rt_leads")
          .update({
            email_verification_status: "queued",
            email_verification_provider: "reoon",
            email_verification_job_id: claimToken,
          })
          .in("id", ids)
          .eq("do_not_contact", false)
          .eq("email_verification_status", "not_checked")
          .select("id,email,draft_status,email_verification_status,email_verification_job_id")
      : await supabase
          .from("rt_leads")
          .update({
            email_verification_status: "queued",
            email_verification_provider: "reoon",
            email_verification_job_id: claimToken,
          })
          .in("id", ids)
          .eq("do_not_contact", false)
          .eq("email_verification_status", "not_checked")
          .eq("draft_status", "not_started")
          .eq("outreach_status", "not_started")
          .select("id,email,draft_status,email_verification_status,email_verification_job_id");

    if (error) {
      throw new Error(`supabase_atomic_claim_failed:${error.code || "unknown"}`);
    }
    claimed.push(...((data || []) as LeadRow[]));
  }
  return claimed;
}

async function releaseClaimedLeads(
  supabase: SupabaseClient,
  claimToken: string,
  revertToNotChecked: boolean,
  reason: string,
): Promise<void> {
  const payload = revertToNotChecked
    ? {
        email_verification_status: "not_checked",
        email_verification_provider: null,
        email_verification_job_id: null,
      }
    : {
        email_verification_status: "error",
        email_verification_reason: reason,
      };

  const { error } = await supabase
    .from("rt_leads")
    .update(payload)
    .eq("email_verification_provider", "reoon")
    .eq("email_verification_job_id", claimToken)
    .eq("email_verification_status", "queued");

  if (error) {
    console.warn(JSON.stringify({ event: "reoon_claim_cleanup_failed", code: error.code || "unknown" }));
  }
}

export async function runVerifyEmailsJob(): Promise<VerifySummary> {
  const dryRun = (process.env.DRY_RUN ?? "true").trim().toLowerCase() !== "false";
  const pollOnly = (process.env.REOON_POLL_ONLY ?? "false").trim().toLowerCase() === "true";
  const batchSize = envInt("REOON_BATCH_SIZE", 150, 1, 2000);
  const pollIntervalSec = envInt("REOON_POLL_INTERVAL_SEC", 20, 5, 120);
  const timeoutSec = envInt("REOON_JOB_TIMEOUT_SEC", 1800, 60, 86400);
  const deadlineBufferSec = envInt("REOON_DEADLINE_BUFFER_SEC", 120, 30, 600);
  const allowRoleAccount = (process.env.REOON_ALLOW_ROLE_ACCOUNT ?? "true").trim().toLowerCase() !== "false";
  const ignoreDailyCap = (process.env.REOON_IGNORE_DAILY_CAP ?? "false").trim().toLowerCase() === "true";
  const apiKey = process.env.REOON_EMAIL_VERIFY_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("Missing REOON_EMAIL_VERIFY_API_KEY");
  }

  const deadlineAt = Date.now() + Math.max(30, timeoutSec - deadlineBufferSec) * 1000;
  const whitelist = parseWhitelist();
  const supabase = createLeadsSupabaseClient();

  const balance = await checkReoonBalance(apiKey);
  const availableCredits = totalReoonCredits(balance);

  const summary: VerifySummary = {
    mode: "verify_emails",
    dry_run: dryRun,
    poll_only: pollOnly,
    whitelist_active: whitelist.length > 0,
    reoon_credits_available: availableCredits,
    resumed_tasks: 0,
    resumed_completed: 0,
    resumed_errored: 0,
    stale_claim_rows: 0,
    verified_today_before_run: 0,
    local_syntax_invalid: 0,
    rejected_or_missing_in_bulk: 0,
    suppressed_invalid_leads: 0,
    new_batch_candidates: 0,
    claimed_for_submission: 0,
    submitted_mode: "none",
    submitted_task_id: null,
    verified_counts: { valid: 0, risky: 0, invalid: 0, unknown: 0 },
    pending_after_run: 0,
    stopped_reason: "completed",
  };

  // Step 1: Resume any previously submitted Reoon bulk tasks to prevent duplicate spend.
  const { data: pendingRows, error: pendingError } = await supabase
    .from("rt_leads")
    .select("id,email,draft_status,email_verification_job_id")
    .eq("email_verification_provider", "reoon")
    .in("email_verification_status", ["queued", "processing"])
    .not("email_verification_job_id", "is", null)
    .limit(5000);

  if (pendingError) {
    throw new Error(`supabase_pending_query_failed:${pendingError.code || "unknown"}`);
  }

  const rowsByTaskId = new Map<string, Pick<LeadRow, "id" | "email" | "draft_status">[]>();
  for (const row of (pendingRows || []) as Pick<LeadRow, "id" | "email" | "draft_status" | "email_verification_job_id">[]) {
    const jobId = row.email_verification_job_id?.trim();
    if (!jobId) continue;
    if (jobId.startsWith(CLAIM_PREFIX)) {
      summary.stale_claim_rows += 1;
      continue;
    }
    const list = rowsByTaskId.get(jobId) || [];
    list.push({ id: row.id, email: row.email, draft_status: row.draft_status });
    rowsByTaskId.set(jobId, list);
  }

  summary.resumed_tasks = rowsByTaskId.size;

  if (!dryRun) {
    for (const [taskId, taskRows] of rowsByTaskId.entries()) {
      if (Date.now() >= deadlineAt) {
        summary.pending_after_run += 1;
        summary.stopped_reason = "deadline_reached_during_resume";
        return summary;
      }
      const outcome = await pollBulkTaskUntilDone(apiKey, taskId, pollIntervalSec * 1000, deadlineAt, pollOnly);
      if (outcome.state === "completed") {
        await persistVerificationResultsForRows(supabase, taskRows, outcome.results, taskId, allowRoleAccount, summary);
        summary.resumed_completed += 1;
      } else if (outcome.state === "terminal_error") {
        await markBulkTaskErrored(supabase, taskId, outcome.taskStatus);
        summary.resumed_errored += 1;
      } else {
        summary.pending_after_run += 1;
      }
    }
  } else if (rowsByTaskId.size > 0) {
    summary.pending_after_run = rowsByTaskId.size;
  }

  if (pollOnly) {
    summary.stopped_reason = summary.pending_after_run > 0 ? "poll_only_still_running" : "poll_only_completed";
    return summary;
  }

  // Never start a second batch while an existing bulk task or pre-claim is still in flight.
  if (summary.stale_claim_rows > 0 || summary.pending_after_run > 0) {
    summary.stopped_reason = "existing_batch_in_progress";
    return summary;
  }

  // Enforce daily Asia/Shanghai batch cap so at-least-once Cloud Scheduler redelivery
  // after completion cannot trigger a second Reoon submission on the same day.
  let remainingDailyBudget = batchSize;
  if (whitelist.length === 0 && !ignoreDailyCap) {
    const verifiedToday = await countVerifiedTodayByReoon(supabase, startOfTodayShanghaiIso());
    summary.verified_today_before_run = verifiedToday;
    remainingDailyBudget = Math.max(0, batchSize - verifiedToday);
    if (remainingDailyBudget <= 0) {
      summary.stopped_reason = "daily_batch_quota_reached";
      return summary;
    }
  }

  // Step 2: Select next batch of not_checked emails (prioritizing leads with opening_line).
  const targetSize = Math.min(remainingDailyBudget, availableCredits);
  if (targetSize <= 0) {
    summary.stopped_reason = "insufficient_reoon_credits";
    return summary;
  }

  const candidates = await fetchCandidates(supabase, targetSize, whitelist);
  const validSyntaxCandidates: LeadRow[] = [];
  const invalidSyntaxLeads: LeadRow[] = [];

  for (const row of candidates) {
    if (!row.email) continue;
    if (isPlausibleEmailSyntax(row.email)) {
      validSyntaxCandidates.push(row);
    } else {
      invalidSyntaxLeads.push(row);
    }
  }

  if (!dryRun && invalidSyntaxLeads.length > 0) {
    const nowIso = new Date().toISOString();
    for (const badLead of invalidSyntaxLeads) {
      await suppressInvalidLeadById(supabase, badLead, "invalid_syntax_local", null, null, nowIso);
      summary.local_syntax_invalid += 1;
      summary.verified_counts.invalid += 1;
      summary.suppressed_invalid_leads += 1;
    }
  } else {
    summary.local_syntax_invalid = invalidSyntaxLeads.length;
  }

  summary.new_batch_candidates = validSyntaxCandidates.length;

  if (validSyntaxCandidates.length === 0) {
    summary.stopped_reason = "no_unchecked_leads";
    return summary;
  }

  if (dryRun) {
    summary.stopped_reason = "dry_run_preview_only";
    return summary;
  }

  // Step 3: Atomically pre-claim rows in Supabase BEFORE calling Reoon to prevent duplicate credit spend.
  const claimToken = `${CLAIM_PREFIX}${randomUUID()}`;
  const claimedRows = await atomicClaimLeadsForReoon(supabase, validSyntaxCandidates, claimToken, whitelist.length > 0);
  summary.claimed_for_submission = claimedRows.length;

  if (claimedRows.length === 0) {
    summary.stopped_reason = "no_rows_claimed_concurrent_run";
    return summary;
  }

  const emails = [...new Set(claimedRows.map((c) => (c.email ? normalizeEmail(c.email) : "")).filter(Boolean))];

  // Small batches (<10, e.g. whitelist test) use single power verify; >=10 use bulk task.
  if (emails.length < 10) {
    summary.submitted_mode = "single_power";
    const resultMap = new Map<string, ReoonSingleResult>();
    try {
      for (const email of emails) {
        if (Date.now() >= deadlineAt) {
          summary.stopped_reason = "deadline_reached";
          break;
        }
        const detail = await verifySingleEmailWithReoon(apiKey, email, "power");
        resultMap.set(email, { ...detail, email });
      }
    } catch (error) {
      await releaseClaimedLeads(supabase, claimToken, false, "reoon_single_verify_error");
      throw error;
    }
    const verifiedRows = claimedRows.filter((r) => r.email && resultMap.has(normalizeEmail(r.email)));
    await persistVerificationResultsForRows(supabase, verifiedRows, resultMap, null, allowRoleAccount, summary);
    if (verifiedRows.length < claimedRows.length) {
      await releaseClaimedLeads(supabase, claimToken, true, "deadline_before_verify");
    }
    return summary;
  }

  summary.submitted_mode = "bulk";
  const taskName = `realismthrift-${new Date().toISOString().slice(0, 16)}`;
  let taskId: string;
  try {
    const created = await createReoonBulkTask(apiKey, emails, taskName);
    taskId = String(created.task_id);
  } catch (error) {
    const definitelyRejected =
      error instanceof ReoonError &&
      ((error.httpStatus !== undefined && error.httpStatus >= 400 && error.httpStatus < 500) ||
        error.code.startsWith("reoon_bulk_create_failed"));
    await releaseClaimedLeads(supabase, claimToken, definitelyRejected, "reoon_bulk_submit_uncertain");
    throw error;
  }

  summary.submitted_task_id = taskId;

  // Transition claimed rows from claimToken -> real Reoon taskId immediately.
  const claimedIds = claimedRows.map((c) => c.id);
  for (let i = 0; i < claimedIds.length; i += 200) {
    const chunk = claimedIds.slice(i, i + 200);
    const { error } = await supabase
      .from("rt_leads")
      .update({
        email_verification_status: "processing",
        email_verification_job_id: taskId,
      })
      .in("id", chunk)
      .eq("email_verification_job_id", claimToken);
    if (error) {
      throw new Error(`supabase_mark_processing_failed:${error.code || "unknown"}`);
    }
  }

  const outcome = await pollBulkTaskUntilDone(apiKey, taskId, pollIntervalSec * 1000, deadlineAt, false);
  if (outcome.state === "completed") {
    await persistVerificationResultsForRows(supabase, claimedRows, outcome.results, taskId, allowRoleAccount, summary);
  } else if (outcome.state === "terminal_error") {
    await markBulkTaskErrored(supabase, taskId, outcome.taskStatus);
    summary.stopped_reason = `bulk_task_${outcome.taskStatus}`;
  } else {
    summary.pending_after_run += 1;
    summary.stopped_reason = "bulk_task_still_running_will_resume";
  }

  return summary;
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("verify-emails.mjs") ||
  process.argv[1]?.endsWith("verify-emails.ts")
) {
  runVerifyEmailsJob()
    .then((summary) => {
      console.log(JSON.stringify(summary));
    })
    .catch((error) => {
      console.error(
        JSON.stringify({
          mode: "verify_emails",
          status: "failed",
          code: error instanceof ReoonError ? error.code : error instanceof Error ? error.message : "unknown_error",
          httpStatus: error instanceof ReoonError ? error.httpStatus : undefined,
        }),
      );
      process.exitCode = 1;
    });
}
