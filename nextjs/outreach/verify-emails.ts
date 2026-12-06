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
  local_syntax_invalid: number;
  rejected_or_missing_in_bulk: number;
  suppressed_invalid_leads: number;
  new_batch_candidates: number;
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
const BLOCKABLE_DRAFT_STATUSES = ["not_started", "queued", "created", "failed"] as const;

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

async function suppressInvalidLeadByEmail(
  supabase: SupabaseClient,
  email: string,
  reason: string,
  taskId: string | null,
  detail: ReoonSingleResult | null,
  nowIso: string,
): Promise<void> {
  // Update rows whose draft_status can transition to 'blocked' cleanly without violating rt_leads CHECK constraints.
  const { error: blockErr } = await supabase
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
      draft_status: "blocked",
    })
    .ilike("email", email)
    .in("draft_status", [...BLOCKABLE_DRAFT_STATUSES]);

  if (blockErr) {
    throw new Error(`supabase_suppress_blockable_failed:${blockErr.code || "unknown"}`);
  }

  // Preserve terminal draft_status values ('sent', 'cancelled', 'blocked', 'not_applicable') while still marking DNC + suppressed.
  const { error: keepErr } = await supabase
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
    })
    .ilike("email", email)
    .not("draft_status", "in", `(${BLOCKABLE_DRAFT_STATUSES.join(",")})`);

  if (keepErr) {
    throw new Error(`supabase_suppress_terminal_failed:${keepErr.code || "unknown"}`);
  }
}

async function persistVerificationResults(
  supabase: SupabaseClient,
  results: Map<string, ReoonSingleResult>,
  taskId: string | null,
  allowRoleAccount: boolean,
  summary: VerifySummary,
): Promise<void> {
  const nowIso = new Date().toISOString();
  for (const [email, detail] of results.entries()) {
    const evaluated = evaluateReoonResult(detail, { allowRoleAccount });
    summary.verified_counts[evaluated.leadStatus] += 1;

    if (evaluated.suppress) {
      await suppressInvalidLeadByEmail(supabase, email, evaluated.reason, taskId, detail, nowIso);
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
      .ilike("email", email);

    if (error) {
      throw new Error(`supabase_rt_leads_update_failed:${error.code || "unknown"}`);
    }
  }

  // Close the Reoon rejected-email hole: any row still in queued/processing for this completed taskId
  // was rejected at submission (e.g. bad syntax) or omitted by Reoon. Mark invalid + suppressed so the task never loops.
  if (taskId) {
    const { data: leftovers, error: leftoverErr } = await supabase
      .from("rt_leads")
      .select("id,email")
      .eq("email_verification_provider", "reoon")
      .eq("email_verification_job_id", taskId)
      .in("email_verification_status", ["queued", "processing"])
      .limit(5000);

    if (leftoverErr) {
      throw new Error(`supabase_leftover_query_failed:${leftoverErr.code || "unknown"}`);
    }

    for (const row of (leftovers || []) as { id: number; email: string | null }[]) {
      summary.rejected_or_missing_in_bulk += 1;
      summary.verified_counts.invalid += 1;
      summary.suppressed_invalid_leads += 1;
      if (row.email) {
        await suppressInvalidLeadByEmail(supabase, normalizeEmail(row.email), "reoon_rejected_or_missing", taskId, null, nowIso);
      } else {
        const { error: idErr } = await supabase
          .from("rt_leads")
          .update({
            email_verification_status: "invalid",
            email_verification_reason: "reoon_rejected_or_missing",
            email_verified_at: nowIso,
          })
          .eq("id", row.id);
        if (idErr) throw new Error(`supabase_leftover_update_failed:${idErr.code || "unknown"}`);
      }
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
  // prioritizing leads with personalized opening_line first so credits are never wasted on historical sends.
  const tiers: { requireOpening: boolean }[] = [
    { requireOpening: true },
    { requireOpening: false },
  ];

  const collected: LeadRow[] = [];
  const seenEmails = new Set<string>();

  for (const tier of tiers) {
    if (collected.length >= batchSize) break;
    const remaining = batchSize - collected.length;
    let query = supabase
      .from("rt_leads")
      .select("id,email,draft_status,email_verification_status,email_verification_job_id")
      .eq("do_not_contact", false)
      .eq("email_verification_status", "not_checked")
      .eq("draft_status", "not_started")
      .eq("outreach_status", "not_started")
      .not("email", "is", null)
      .order("id", { ascending: true })
      .limit(remaining * 2);

    if (tier.requireOpening) {
      query = query.not("opening_line", "is", null);
    }

    const { data, error } = await query;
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

export async function runVerifyEmailsJob(): Promise<VerifySummary> {
  const dryRun = (process.env.DRY_RUN ?? "true").trim().toLowerCase() !== "false";
  const pollOnly = (process.env.REOON_POLL_ONLY ?? "false").trim().toLowerCase() === "true";
  const batchSize = envInt("REOON_BATCH_SIZE", 150, 1, 2000);
  const pollIntervalSec = envInt("REOON_POLL_INTERVAL_SEC", 20, 5, 120);
  const timeoutSec = envInt("REOON_JOB_TIMEOUT_SEC", 1800, 60, 86400);
  const deadlineBufferSec = envInt("REOON_DEADLINE_BUFFER_SEC", 120, 30, 600);
  const allowRoleAccount = (process.env.REOON_ALLOW_ROLE_ACCOUNT ?? "true").trim().toLowerCase() !== "false";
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
    local_syntax_invalid: 0,
    rejected_or_missing_in_bulk: 0,
    suppressed_invalid_leads: 0,
    new_batch_candidates: 0,
    submitted_mode: "none",
    submitted_task_id: null,
    verified_counts: { valid: 0, risky: 0, invalid: 0, unknown: 0 },
    pending_after_run: 0,
    stopped_reason: "completed",
  };

  // Step 1: Resume any previously submitted Reoon bulk tasks to prevent duplicate spend.
  const { data: pendingRows, error: pendingError } = await supabase
    .from("rt_leads")
    .select("email_verification_job_id")
    .eq("email_verification_provider", "reoon")
    .in("email_verification_status", ["queued", "processing"])
    .not("email_verification_job_id", "is", null)
    .limit(5000);

  if (pendingError) {
    throw new Error(`supabase_pending_query_failed:${pendingError.code || "unknown"}`);
  }

  const pendingTaskIds = [
    ...new Set(
      ((pendingRows || []) as { email_verification_job_id: string | null }[])
        .map((r) => r.email_verification_job_id?.trim())
        .filter((v): v is string => Boolean(v)),
    ),
  ];
  summary.resumed_tasks = pendingTaskIds.length;

  if (!dryRun) {
    for (const taskId of pendingTaskIds) {
      if (Date.now() >= deadlineAt) {
        summary.pending_after_run += 1;
        summary.stopped_reason = "deadline_reached_during_resume";
        return summary;
      }
      const outcome = await pollBulkTaskUntilDone(apiKey, taskId, pollIntervalSec * 1000, deadlineAt, pollOnly);
      if (outcome.state === "completed") {
        await persistVerificationResults(supabase, outcome.results, taskId, allowRoleAccount, summary);
        summary.resumed_completed += 1;
      } else if (outcome.state === "terminal_error") {
        await markBulkTaskErrored(supabase, taskId, outcome.taskStatus);
        summary.resumed_errored += 1;
      } else {
        summary.pending_after_run += 1;
      }
    }
  } else if (pendingTaskIds.length > 0) {
    summary.pending_after_run = pendingTaskIds.length;
  }

  if (pollOnly) {
    summary.stopped_reason = summary.pending_after_run > 0 ? "poll_only_still_running" : "poll_only_completed";
    return summary;
  }

  // Step 2: Select next batch of not_checked emails (prioritizing leads with opening_line).
  const targetSize = Math.min(batchSize, availableCredits);
  if (targetSize <= 0) {
    summary.stopped_reason = "insufficient_reoon_credits";
    return summary;
  }

  const candidates = await fetchCandidates(supabase, targetSize, whitelist);
  const validSyntaxCandidates: LeadRow[] = [];
  const invalidSyntaxEmails: string[] = [];

  for (const row of candidates) {
    if (!row.email) continue;
    if (isPlausibleEmailSyntax(row.email)) {
      validSyntaxCandidates.push(row);
    } else {
      invalidSyntaxEmails.push(row.email);
    }
  }

  if (!dryRun && invalidSyntaxEmails.length > 0) {
    const nowIso = new Date().toISOString();
    for (const badEmail of invalidSyntaxEmails) {
      await suppressInvalidLeadByEmail(supabase, badEmail, "invalid_syntax_local", null, null, nowIso);
      summary.local_syntax_invalid += 1;
      summary.verified_counts.invalid += 1;
      summary.suppressed_invalid_leads += 1;
    }
  } else {
    summary.local_syntax_invalid = invalidSyntaxEmails.length;
  }

  const emails = [...new Set(validSyntaxCandidates.map((c) => c.email).filter((e): e is string => Boolean(e)))];
  summary.new_batch_candidates = emails.length;

  if (emails.length === 0) {
    summary.stopped_reason = "no_unchecked_leads";
    return summary;
  }

  if (dryRun) {
    summary.stopped_reason = "dry_run_preview_only";
    return summary;
  }

  // Step 3: For small batches (<10, e.g. whitelist test), use single power verify; for >=10 use bulk task.
  if (emails.length < 10) {
    summary.submitted_mode = "single_power";
    const resultMap = new Map<string, ReoonSingleResult>();
    for (const email of emails) {
      if (Date.now() >= deadlineAt) {
        summary.stopped_reason = "deadline_reached";
        break;
      }
      const detail = await verifySingleEmailWithReoon(apiKey, email, "power");
      resultMap.set(email, { ...detail, email });
    }
    await persistVerificationResults(supabase, resultMap, null, allowRoleAccount, summary);
    return summary;
  }

  summary.submitted_mode = "bulk";
  const taskName = `realismthrift-${new Date().toISOString().slice(0, 16)}`;
  const created = await createReoonBulkTask(apiKey, emails, taskName);
  const taskId = String(created.task_id);
  summary.submitted_task_id = taskId;

  // Stamp processing + job_id immediately so future runs resume instead of resubmitting.
  const leadIds = validSyntaxCandidates.map((c) => c.id);
  for (let i = 0; i < leadIds.length; i += 200) {
    const chunk = leadIds.slice(i, i + 200);
    const { error } = await supabase
      .from("rt_leads")
      .update({
        email_verification_status: "processing",
        email_verification_provider: "reoon",
        email_verification_job_id: taskId,
      })
      .in("id", chunk);
    if (error) {
      throw new Error(`supabase_mark_processing_failed:${error.code || "unknown"}`);
    }
  }

  const outcome = await pollBulkTaskUntilDone(apiKey, taskId, pollIntervalSec * 1000, deadlineAt, false);
  if (outcome.state === "completed") {
    await persistVerificationResults(supabase, outcome.results, taskId, allowRoleAccount, summary);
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
