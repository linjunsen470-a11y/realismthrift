import { randomInt } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { sql } from "drizzle-orm";
import { createSupabaseAuthRetryFetch } from "../lib/inquiries/supabase-fetch";
import { GmailError, OutreachError, OUTREACH_SENDER, sendingEnabled } from "../lib/outreach/config";
import { outreachDatabase } from "../lib/outreach/database";
import { createColdEmailDraft, registerColdEmailContact } from "../lib/outreach/drafts";
import { listGmailMessages, verifyGmailAccount } from "../lib/outreach/gmail";
import { readSendQuota, sendingConfiguration } from "../lib/outreach/readiness";
import { reconcileOutreachSend, reviewOutreachDraft, sendApprovedOutreach } from "../lib/outreach/sending";
import {
  evaluateReoonResult,
  normalizeEmail,
  verifySingleEmailWithReoon,
  type LeadVerificationStatus,
} from "./reoon";

type PendingSendRow = {
  id: string;
  status: string;
};

type CandidateDraftRow = {
  id: string;
  contact_id: string;
  email: string;
  draft_id: string;
  marketing_status: string;
  created_at: string;
};

type LeadVerificationRow = {
  id: number;
  email: string;
  company: string | null;
  country: string | null;
  email_verification_status: string | null;
  do_not_contact: boolean;
  opening_line: string | null;
  draft_status: string | null;
  outreach_status: string | null;
};

export type ScheduledSendSummary = {
  mode: "scheduled_send";
  dry_run: boolean;
  whitelist_active: boolean;
  require_verified_email: boolean;
  auto_create_drafts: boolean;
  reconciled_checked: number;
  reconciled_sent: number;
  unresolved_unknown: number;
  quota_day: string;
  quota_used_start: number;
  quota_remaining_start: number;
  remaining_batches_today: number;
  target_batch_size: number;
  drafts_auto_created: number;
  drafts_ready_to_create_preview: number;
  stale_404_already_sent_in_gmail: number;
  stale_404_cancelled_or_preview: number;
  candidates_loaded: number;
  candidates_after_filters: number;
  attempted: number;
  sent_or_reviewed: number;
  verified_on_demand: number;
  skipped_by_reason: Record<string, number>;
  stopped_reason: string;
};

const FATAL_SEND_ERROR_CODES = new Set([
  "daily_limit",
  "quota_snapshot_stale",
  "send_unknown_reconcile_before_retry",
  "sending_disabled",
  "wrong_gmail_account",
  "gmail_not_connected",
  "dkim_not_configured",
  "database_unavailable",
  "service_unavailable",
]);

const DEFAULT_SUBJECT = "Wholesale used clothes, shoes & bags supply from China";
const BODY_PARAGRAPHS = [
  "We are RealismThrift, a sorting factory in Guangdong, China supplying graded wholesale used Clothes, Shoes, and Bags to importers and thrift stores across 100+ countries.",
  "If you are currently sourcing sorted bales or mixed containers, I would be happy to share our latest packing list, grade photos, and factory pricing.",
  "Would you like me to send over our current catalog?",
];

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid integer for ${name}`);
  }
  return parsed;
}

function parseCsvLower(value: string | undefined): string[] {
  return (value || "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}

function increment(map: Record<string, number>, key: string): void {
  map[key] = (map[key] || 0) + 1;
}

function createLeadsSupabaseClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL?.trim();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim() || "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  const apiKey = secretKey || serviceRoleKey;
  if (!url || !apiKey) {
    throw new OutreachError("service_unavailable", 503);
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

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function parseBatchHours(raw?: string): number[] {
  if (!raw?.trim()) return [];
  const hours = raw
    .split(/[/,;\s]+/)
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((h) => Number.isInteger(h) && h >= 0 && h <= 23);
  return [...new Set(hours)].sort((a, b) => a - b);
}

function currentShanghaiHour(now = new Date()): number {
  const raw = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    hour12: false,
  }).format(now);
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed % 24 : 0;
}

async function countReadyValidLeads(supabase: SupabaseClient): Promise<number> {
  const { count, error } = await supabase
    .from("rt_leads")
    .select("id", { count: "exact", head: true })
    .eq("email_verification_status", "valid")
    .eq("do_not_contact", false)
    .eq("draft_status", "not_started")
    .eq("outreach_status", "not_started")
    .not("opening_line", "is", null)
    .not("email", "is", null);
  if (error) {
    throw new OutreachError("database_unavailable", 503);
  }
  return count ?? 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isLeadVerificationAllowed(
  status: string | null | undefined,
  options: { requireVerified: boolean; allowRisky: boolean },
): { allowed: boolean; reason?: string } {
  if (!options.requireVerified) {
    return { allowed: true };
  }
  const normalized = (status || "").trim().toLowerCase();
  if (normalized === "valid") return { allowed: true };
  if (normalized === "risky") {
    return options.allowRisky ? { allowed: true } : { allowed: false, reason: "email_verification_risky" };
  }
  if (normalized === "invalid") {
    return { allowed: false, reason: "email_verification_invalid" };
  }
  return { allowed: false, reason: `email_not_verified:${normalized || "missing"}` };
}

export function isFatalSendError(error: unknown): boolean {
  if (error instanceof GmailError) {
    return error.stage === "oauth_token" || error.httpStatus === 429 || error.httpStatus >= 500;
  }
  if (error instanceof OutreachError) {
    return FATAL_SEND_ERROR_CODES.has(error.code);
  }
  return true;
}

async function loadLeadVerificationMap(
  supabase: SupabaseClient,
  emails: string[],
): Promise<Map<string, LeadVerificationRow>> {
  const map = new Map<string, LeadVerificationRow>();
  const unique = [...new Set(emails.map(normalizeEmail).filter(Boolean))];
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200);
    const { data, error } = await supabase
      .from("rt_leads")
      .select("id,email,company,country,email_verification_status,do_not_contact,opening_line,draft_status,outreach_status")
      .in("email", chunk);
    if (error) {
      throw new OutreachError("database_unavailable", 503);
    }
    for (const row of (data || []) as LeadVerificationRow[]) {
      const normalized = normalizeEmail(row.email);
      const existing = map.get(normalized);
      if (!existing || row.do_not_contact) {
        map.set(normalized, { ...row, email: normalized });
      }
    }

    // Fallback case-insensitive lookup for any emails not matched by exact lowercase `.in()`,
    // escaping LIKE wildcards (`%`, `_`, `\`) and verifying exact normalized equality in JS.
    const missed = chunk.filter((email) => !map.has(email));
    for (const email of missed) {
      const { data: ciData, error: ciErr } = await supabase
        .from("rt_leads")
        .select("id,email,company,country,email_verification_status,do_not_contact,opening_line,draft_status,outreach_status")
        .ilike("email", escapeLikePattern(email))
        .limit(5);
      if (ciErr) {
        throw new OutreachError("database_unavailable", 503);
      }
      for (const row of (ciData || []) as LeadVerificationRow[]) {
        const normalized = normalizeEmail(row.email);
        if (normalized !== email) continue;
        const existing = map.get(normalized);
        if (!existing || row.do_not_contact) {
          map.set(normalized, { ...row, email: normalized });
        }
      }
    }
  }
  return map;
}

async function verifyOnDemandWithReoon(
  supabase: SupabaseClient,
  lead: Pick<LeadVerificationRow, "id" | "email">,
  allowRoleAccount: boolean,
): Promise<LeadVerificationStatus> {
  const apiKey = process.env.REOON_EMAIL_VERIFY_API_KEY?.trim();
  if (!apiKey) {
    throw new OutreachError("reoon_not_configured", 503);
  }
  const detail = await verifySingleEmailWithReoon(apiKey, lead.email, "power");
  const evaluated = evaluateReoonResult(detail, { allowRoleAccount });
  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from("rt_leads")
    .update({
      email_verification_status: evaluated.leadStatus,
      email_verification_provider: "reoon",
      email_verification_reason: evaluated.rawStatus,
      email_verified_at: nowIso,
      email_verification_result: detail,
      ...(evaluated.suppress
        ? {
            do_not_contact: true,
            do_not_contact_reason: evaluated.reason,
            do_not_contact_source: "reoon",
            do_not_contact_at: nowIso,
            outreach_status: "suppressed",
          }
        : {}),
    })
    .eq("id", lead.id);
  if (error) {
    throw new OutreachError("database_unavailable", 503);
  }
  return evaluated.leadStatus;
}

async function hasPriorGmailSentTo(email: string): Promise<boolean> {
  const safe = normalizeEmail(email).replace(/["\\]/g, "");
  if (!safe) return false;
  const sent = await listGmailMessages(`in:sent to:"${safe}"`);
  return sent.length > 0;
}

async function preparePersonalizedDrafts(
  supabase: SupabaseClient,
  limitCount: number,
  testWhitelist: string[],
  dryRun: boolean,
  skippedByReason: Record<string, number>,
): Promise<{ created: number; previewCount: number }> {
  const { data, error } =
    testWhitelist.length > 0
      ? await supabase
          .from("rt_leads")
          .select("id,email,company,country,opening_line,draft_status,outreach_status,email_verification_status,do_not_contact")
          .eq("email_verification_status", "valid")
          .eq("do_not_contact", false)
          .eq("draft_status", "not_started")
          .eq("outreach_status", "not_started")
          .not("opening_line", "is", null)
          .not("email", "is", null)
          .in("email", testWhitelist)
          .order("id", { ascending: true })
          .limit(Math.min(limitCount * 2, 200))
      : await supabase
          .from("rt_leads")
          .select("id,email,company,country,opening_line,draft_status,outreach_status,email_verification_status,do_not_contact")
          .eq("email_verification_status", "valid")
          .eq("do_not_contact", false)
          .eq("draft_status", "not_started")
          .eq("outreach_status", "not_started")
          .not("opening_line", "is", null)
          .not("email", "is", null)
          .order("id", { ascending: true })
          .limit(Math.min(limitCount * 2, 200));
  if (error) {
    throw new OutreachError("database_unavailable", 503);
  }
  const leads = (data || []) as LeadVerificationRow[];
  if (dryRun) {
    return { created: 0, previewCount: Math.min(leads.length, limitCount) };
  }

  const subject = process.env.OUTREACH_DEFAULT_SUBJECT?.trim() || DEFAULT_SUBJECT;
  let created = 0;

  for (const lead of leads) {
    if (created >= limitCount) break;
    const email = normalizeEmail(lead.email);
    const opening = lead.opening_line?.trim();
    if (!email || !opening) continue;

    try {
      // Mailbox-level anti-duplicate check in production mode: never draft if Gmail Sent already emailed this recipient.
      if (testWhitelist.length === 0 && (await hasPriorGmailSentTo(email))) {
        increment(skippedByReason, "auto_draft_already_sent_in_gmail");
        await supabase
          .from("rt_leads")
          .update({ draft_status: "sent", outreach_status: "completed" })
          .eq("id", lead.id)
          .eq("do_not_contact", false);
        continue;
      }

      const registered = await registerColdEmailContact(
        email,
        undefined,
        lead.company || undefined,
        lead.country || undefined,
      );
      const contact = registered.contact as { id: string } | null;
      if (!contact?.id || !registered.cold_email_allowed) {
        increment(skippedByReason, "auto_draft_contact_not_eligible");
        continue;
      }

      // Guard against creating duplicate drafts if outreach_messages already has a draft/sent record for this contact.
      const existingStatuses = testWhitelist.length > 0 ? sql`('draft', 'sending', 'send_unknown')` : sql`('draft', 'sending', 'sent', 'send_unknown')`;
      const existing = await outreachDatabase().execute<{ id: string }>(sql`
        select id from outreach_messages
        where contact_id = ${contact.id}::uuid
          and sender = ${OUTREACH_SENDER}
          and purpose = 'cold_marketing'
          and status in ${existingStatuses}
        limit 1
      `);
      if (existing.rows.length > 0) {
        increment(skippedByReason, "auto_draft_already_exists");
        continue;
      }

      const draft = await createColdEmailDraft(contact.id, subject, [opening, ...BODY_PARAGRAPHS]);
      const { error: syncErr } = await supabase
        .from("rt_leads")
        .update({
          draft_status: "created",
          gmail_draft_id: draft.draft_id,
          gmail_message_id: draft.message_id,
          draft_created_at: new Date().toISOString(),
        })
        .eq("id", lead.id);
      if (syncErr) {
        console.warn(JSON.stringify({ event: "rt_leads_draft_sync_failed", lead_id: lead.id, code: syncErr.code }));
      }
      created += 1;
      console.log(JSON.stringify({ event: "auto_draft_created", outreach_id: draft.outreach_id, lead_id: lead.id }));
    } catch (err) {
      const code = err instanceof OutreachError ? err.code : "auto_draft_error";
      increment(skippedByReason, `auto_draft_${code}`);
      console.warn(JSON.stringify({ event: "auto_draft_skipped", lead_id: lead.id, code }));
      if (isFatalSendError(err)) break;
    }
  }

  return { created, previewCount: leads.length };
}

export async function runScheduledSendJob(): Promise<ScheduledSendSummary> {
  const dryRun = (process.env.DRY_RUN ?? "true").trim().toLowerCase() !== "false";
  const maxPerRun = envInt("OUTREACH_JOB_MAX_PER_RUN", 50, 1, 150);
  const batchHours = parseBatchHours(process.env.OUTREACH_JOB_BATCH_HOURS);
  const minDelaySec = envInt("OUTREACH_JOB_MIN_DELAY_SEC", 8, 0, 300);
  const maxDelaySec = envInt("OUTREACH_JOB_MAX_DELAY_SEC", 20, minDelaySec, 600);
  const timeoutSec = envInt("OUTREACH_JOB_TIMEOUT_SEC", 1800, 60, 86400);
  const deadlineBufferSec = envInt("OUTREACH_JOB_DEADLINE_BUFFER_SEC", 120, 30, 600);
  const fetchLimit = envInt("OUTREACH_JOB_FETCH_LIMIT", 200, 10, 1000);
  const abortOnUnknown = (process.env.OUTREACH_JOB_ABORT_ON_UNKNOWN ?? "true").trim().toLowerCase() !== "false";
  const requireVerified = (process.env.OUTREACH_REQUIRE_VERIFIED_EMAIL ?? "true").trim().toLowerCase() !== "false";
  const requireOpeningLine = (process.env.OUTREACH_REQUIRE_OPENING_LINE ?? "false").trim().toLowerCase() === "true";
  const autoCreateDrafts = (process.env.OUTREACH_AUTO_CREATE_DRAFTS ?? "true").trim().toLowerCase() !== "false";
  const recover404Drafts = (process.env.OUTREACH_RECOVER_404_DRAFTS ?? "true").trim().toLowerCase() !== "false";
  const allowRisky = (process.env.OUTREACH_ALLOW_RISKY_EMAILS ?? "false").trim().toLowerCase() === "true";
  const verifyOnDemand = (process.env.OUTREACH_VERIFY_ON_DEMAND ?? "false").trim().toLowerCase() === "true";
  const allowRoleAccount = (process.env.REOON_ALLOW_ROLE_ACCOUNT ?? "true").trim().toLowerCase() !== "false";
  const allowedMarketingStatuses = parseCsvLower(process.env.OUTREACH_JOB_MARKETING_STATUS || "eligible,held");
  const testWhitelist = parseCsvLower(process.env.OUTREACH_TEST_RECIPIENTS);

  const deadlineAt = Date.now() + Math.max(30, timeoutSec - deadlineBufferSec) * 1000;
  const skippedByReason: Record<string, number> = {};

  if (!dryRun && !sendingEnabled()) {
    throw new OutreachError("sending_disabled", 409);
  }

  // Verify Gmail account matches jason@realismthriftglobal.com before doing anything.
  await verifyGmailAccount();

  // Step 1: Mandatory reconciliation of any sending/send_unknown records before claiming new sends.
  const pendingResult = await outreachDatabase().execute<PendingSendRow>(sql`
    select m.id, m.status
    from outreach_messages m
    where m.sender = ${OUTREACH_SENDER}
      and m.purpose = 'cold_marketing'
      and m.status in ('sending', 'send_unknown')
    order by m.updated_at asc
    limit 100
  `);

  let reconciledSent = 0;
  let unresolvedUnknown = 0;
  for (const row of pendingResult.rows) {
    const reconciled = await reconcileOutreachSend(row.id);
    if (reconciled.status === "sent") {
      reconciledSent += 1;
      console.log(JSON.stringify({ event: "reconciled_sent", outreach_id: row.id }));
    } else {
      unresolvedUnknown += 1;
      console.warn(JSON.stringify({ event: "unresolved_send_unknown", outreach_id: row.id }));
    }
  }

  // Step 2: Check Asia/Shanghai 150/day quota snapshot (Gmail Sent + unmatched gateway reservations).
  const quota = await readSendQuota();
  const config = sendingConfiguration();

  const summary: ScheduledSendSummary = {
    mode: "scheduled_send",
    dry_run: dryRun,
    whitelist_active: testWhitelist.length > 0,
    require_verified_email: requireVerified,
    auto_create_drafts: autoCreateDrafts,
    reconciled_checked: pendingResult.rows.length,
    reconciled_sent: reconciledSent,
    unresolved_unknown: unresolvedUnknown,
    quota_day: quota.day,
    quota_used_start: quota.used,
    quota_remaining_start: quota.remaining,
    remaining_batches_today: 1,
    target_batch_size: Math.min(maxPerRun, quota.remaining),
    drafts_auto_created: 0,
    drafts_ready_to_create_preview: 0,
    stale_404_already_sent_in_gmail: 0,
    stale_404_cancelled_or_preview: 0,
    candidates_loaded: 0,
    candidates_after_filters: 0,
    attempted: 0,
    sent_or_reviewed: 0,
    verified_on_demand: 0,
    skipped_by_reason: skippedByReason,
    stopped_reason: "completed",
  };

  if (unresolvedUnknown > 0 && abortOnUnknown) {
    summary.stopped_reason = "aborted_unresolved_send_unknown";
    return summary;
  }

  if (quota.remaining <= 0) {
    summary.stopped_reason = "daily_quota_exhausted";
    return summary;
  }

  const supabase = createLeadsSupabaseClient();
  let targetCount = Math.min(maxPerRun, quota.remaining);

  // Evenly spread available verified leads across remaining scheduled batches today so later
  // batches do not run empty on days when Reoon yields fewer than 150 valid addresses.
  if (testWhitelist.length === 0 && batchHours.length > 1) {
    const nowHour = currentShanghaiHour();
    const remainingBatches = Math.max(1, batchHours.filter((h) => h >= nowHour).length);
    summary.remaining_batches_today = remainingBatches;
    if (remainingBatches > 1) {
      const readyValidCount = await countReadyValidLeads(supabase);
      const effectivePool = Math.min(readyValidCount, quota.remaining);
      if (effectivePool > 0) {
        targetCount = Math.min(maxPerRun, quota.remaining, Math.max(1, Math.ceil(effectivePool / remainingBatches)));
      }
    }
  }
  summary.target_batch_size = targetCount;

  // Step 2.5: Automatically prepare Gmail drafts from verified rt_leads that already have opening_line filled.
  if (autoCreateDrafts) {
    const prep = await preparePersonalizedDrafts(supabase, targetCount, testWhitelist, dryRun, skippedByReason);
    summary.drafts_auto_created = prep.created;
    summary.drafts_ready_to_create_preview = prep.previewCount;
  }

  // Step 3: Load candidate drafts safely within outreach_execute allowlist.
  const seenContacts = new Set<string>();
  const sendableCandidates: (CandidateDraftRow & { leadId: number | null })[] = [];

  const maxScanRows = testWhitelist.length > 0 ? Math.min(fetchLimit, 100) : Math.max(fetchLimit, 4000);
  const pageSize = Math.min(fetchLimit, 200);
  const whitelistCondition =
    testWhitelist.length > 0 && testWhitelist.length <= 20
      ? sql`and c.email in (${sql.join(testWhitelist.map((e) => sql`${e}`), sql`, `)})`
      : sql``;
  const priorSendExclusion =
    testWhitelist.length > 0
      ? sql`and not exists (
          select 1
          from outreach_messages m2
          where m2.contact_id = m.contact_id
            and m2.sender = ${OUTREACH_SENDER}
            and m2.purpose = 'cold_marketing'
            and m2.status in ('sending', 'send_unknown')
        )`
      : sql`and not exists (
          select 1
          from outreach_messages m2
          where m2.contact_id = m.contact_id
            and m2.sender = ${OUTREACH_SENDER}
            and m2.purpose = 'cold_marketing'
            and m2.status in ('sending', 'sent', 'send_unknown')
        )`;

  for (let offset = 0; offset < maxScanRows && sendableCandidates.length < targetCount * 2; offset += pageSize) {
    const candidatesResult = await outreachDatabase().execute<CandidateDraftRow>(sql`
      select m.id, m.contact_id, c.email, m.draft_id, c.marketing_status, m.created_at
      from outreach_messages m
      join outreach_contacts c on c.id = m.contact_id
      where m.sender = ${OUTREACH_SENDER}
        and m.purpose = 'cold_marketing'
        and m.status = 'draft'
        and m.draft_id is not null
        and c.safety_block is null
        and c.conversation_paused = false
        and c.marketing_status in ('held', 'eligible')
        ${whitelistCondition}
        ${priorSendExclusion}
      order by m.created_at asc
      limit ${pageSize}
      offset ${offset}
    `);

    if (candidatesResult.rows.length === 0) break;
    summary.candidates_loaded += candidatesResult.rows.length;

    const pageFiltered: CandidateDraftRow[] = [];
    for (const row of candidatesResult.rows) {
      if (seenContacts.has(row.contact_id)) {
        increment(skippedByReason, "duplicate_contact_draft");
        continue;
      }
      seenContacts.add(row.contact_id);

      const email = normalizeEmail(row.email);
      if (!allowedMarketingStatuses.includes(row.marketing_status.toLowerCase())) {
        increment(skippedByReason, `marketing_status_${row.marketing_status}`);
        continue;
      }
      if (testWhitelist.length > 0 && !testWhitelist.includes(email)) {
        increment(skippedByReason, "not_in_test_whitelist");
        continue;
      }
      pageFiltered.push({ ...row, email });
    }

    if (pageFiltered.length > 0) {
      const leadMap = await loadLeadVerificationMap(
        supabase,
        pageFiltered.map((c) => c.email),
      );

      for (const candidate of pageFiltered) {
        const lead = leadMap.get(candidate.email);
        if (lead?.do_not_contact) {
          increment(skippedByReason, "lead_do_not_contact");
          continue;
        }
        if (lead?.draft_status && ["blocked", "cancelled", "sent"].includes(lead.draft_status)) {
          increment(skippedByReason, `lead_draft_${lead.draft_status}`);
          continue;
        }
        if (
          lead?.outreach_status &&
          ["paused", "suppressed", "completed", "replied", "bounced"].includes(lead.outreach_status)
        ) {
          increment(skippedByReason, `lead_outreach_${lead.outreach_status}`);
          continue;
        }
        if (requireOpeningLine && !lead?.opening_line?.trim()) {
          increment(skippedByReason, "missing_opening_line");
          continue;
        }

        let check = isLeadVerificationAllowed(lead?.email_verification_status, {
          requireVerified,
          allowRisky,
        });

        if (
          !check.allowed &&
          verifyOnDemand &&
          !dryRun &&
          lead &&
          (!lead.email_verification_status || lead.email_verification_status === "not_checked")
        ) {
          const verifiedStatus = await verifyOnDemandWithReoon(supabase, lead, allowRoleAccount);
          summary.verified_on_demand += 1;
          check = isLeadVerificationAllowed(verifiedStatus, { requireVerified, allowRisky });
        }

        if (!check.allowed) {
          increment(skippedByReason, check.reason || "email_not_verified");
          continue;
        }

        sendableCandidates.push({ ...candidate, leadId: lead?.id ?? null });
      }
    }

    if (candidatesResult.rows.length < pageSize) break;
  }

  summary.candidates_after_filters = sendableCandidates.length;

  if (sendableCandidates.length === 0) {
    summary.stopped_reason = "no_eligible_verified_drafts";
    return summary;
  }

  let sentOrReviewed = 0;

  // Step 4: Execute sends (or full dry-run draft reviews) with graceful deadline & random pacing.
  for (const candidate of sendableCandidates) {
    if (sentOrReviewed >= targetCount) {
      summary.stopped_reason = sentOrReviewed >= quota.remaining ? "daily_quota_reached" : "batch_limit_reached";
      break;
    }
    if (Date.now() >= deadlineAt) {
      summary.stopped_reason = "deadline_buffer_reached";
      break;
    }

    summary.attempted += 1;
    try {
      if (dryRun) {
        await reviewOutreachDraft(candidate.id);
        sentOrReviewed += 1;
        summary.sent_or_reviewed = sentOrReviewed;
        console.log(
          JSON.stringify({
            event: "dry_run_draft_ok",
            outreach_id: candidate.id,
            dkim_configured: config.dkim_configured,
          }),
        );
      } else {
        const result = await sendApprovedOutreach(candidate.id);
        sentOrReviewed += 1;
        summary.sent_or_reviewed = sentOrReviewed;
        const sentMessageId =
          "message_id" in result && typeof result.message_id === "string" ? result.message_id : null;
        const sentThreadId =
          "thread_id" in result && typeof result.thread_id === "string" ? result.thread_id : null;
        // Keep rt_leads synchronized with sent outreach messages using exact lead primary key.
        if (candidate.leadId !== null) {
          await supabase
            .from("rt_leads")
            .update({
              draft_status: "sent",
              outreach_status: "completed",
              gmail_message_id: sentMessageId,
              gmail_thread_id: sentThreadId,
              last_contacted_at: new Date().toISOString(),
            })
            .eq("id", candidate.leadId)
            .eq("do_not_contact", false);
        }
        console.log(
          JSON.stringify({
            event: "outreach_sent",
            outreach_id: candidate.id,
            status: result.status,
          }),
        );
      }
    } catch (error) {
      // Safe 404 stale-draft recovery: distinguish manually-sent drafts (in Gmail Sent -> NEVER resend!)
      // from deleted/discarded Gmail drafts (0 in Gmail Sent -> safe to cancel stale record and reset to not_started).
      if (recover404Drafts && error instanceof GmailError && error.stage === "gmail_api" && error.httpStatus === 404) {
        const alreadySentInGmail = await hasPriorGmailSentTo(candidate.email);
        if (alreadySentInGmail) {
          summary.stale_404_already_sent_in_gmail += 1;
          increment(skippedByReason, "stale_404_already_sent_in_gmail");
          if (!dryRun) {
            await outreachDatabase().execute(sql`
              update outreach_messages
              set status = 'cancelled', updated_at = now()
              where id = ${candidate.id}::uuid and status = 'draft'
            `);
            if (candidate.leadId !== null) {
              await supabase
                .from("rt_leads")
                .update({ draft_status: "sent", outreach_status: "completed" })
                .eq("id", candidate.leadId)
                .eq("do_not_contact", false);
            }
          }
          console.warn(
            JSON.stringify({
              event: "stale_404_already_sent_in_gmail",
              outreach_id: candidate.id,
              dry_run: dryRun,
            }),
          );
          continue;
        }

        summary.stale_404_cancelled_or_preview += 1;
        increment(skippedByReason, dryRun ? "stale_404_safe_to_rebuild_preview" : "stale_404_cancelled_for_rebuild");
        if (!dryRun) {
          await outreachDatabase().execute(sql`
            update outreach_messages
            set status = 'cancelled', updated_at = now()
            where id = ${candidate.id}::uuid and status = 'draft'
          `);
          if (candidate.leadId !== null) {
            await supabase
              .from("rt_leads")
              .update({
                draft_status: "not_started",
                gmail_draft_id: null,
                gmail_message_id: null,
                gmail_thread_id: null,
                draft_created_at: null,
              })
              .eq("id", candidate.leadId)
              .eq("draft_status", "created")
              .eq("do_not_contact", false);
          }
        }
        console.log(
          JSON.stringify({
            event: dryRun ? "stale_404_safe_to_rebuild_preview" : "stale_404_cancelled_for_rebuild",
            outreach_id: candidate.id,
          }),
        );
        continue;
      }

      const code = error instanceof OutreachError ? error.code : "unexpected_error";
      increment(skippedByReason, code);
      console.warn(
        JSON.stringify({
          event: dryRun ? "dry_run_draft_skipped" : "outreach_send_error",
          outreach_id: candidate.id,
          code,
          ...(error instanceof GmailError ? { httpStatus: error.httpStatus, stage: error.stage } : {}),
        }),
      );
      if (isFatalSendError(error)) {
        summary.stopped_reason = `stopped_on_${code}`;
        break;
      }
      continue;
    }

    if (!dryRun && sentOrReviewed < targetCount) {
      const delaySec = maxDelaySec > minDelaySec ? randomInt(minDelaySec, maxDelaySec + 1) : minDelaySec;
      const delayMs = delaySec * 1000;
      if (Date.now() + delayMs >= deadlineAt) {
        summary.stopped_reason = "deadline_buffer_before_delay";
        break;
      }
      if (delayMs > 0) {
        await sleep(delayMs);
      }
    }
  }

  return summary;
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("scheduled-send.mjs") ||
  process.argv[1]?.endsWith("scheduled-send.ts")
) {
  runScheduledSendJob()
    .then((summary) => {
      console.log(JSON.stringify(summary));
    })
    .catch((error) => {
      console.error(
        JSON.stringify({
          mode: "scheduled_send",
          status: "failed",
          code: error instanceof OutreachError ? error.code : error instanceof Error ? error.message : "unknown_error",
          ...(error instanceof GmailError ? { httpStatus: error.httpStatus, stage: error.stage } : {}),
        }),
      );
      process.exitCode = 1;
    });
}
