export type LeadVerificationStatus = "valid" | "invalid" | "risky" | "unknown";

export type ReoonBalance = {
  api_status: string;
  remaining_daily_credits: number;
  remaining_instant_credits: number;
  status: string;
};

export type ReoonSingleResult = {
  email: string;
  status: string;
  overall_score?: number;
  username?: string;
  domain?: string;
  is_safe_to_send?: boolean;
  is_valid_syntax?: boolean;
  is_disposable?: boolean;
  is_role_account?: boolean;
  can_connect_smtp?: boolean;
  has_inbox_full?: boolean;
  is_catch_all?: boolean;
  is_deliverable?: boolean;
  is_disabled?: boolean;
  is_spamtrap?: boolean;
  is_free_email?: boolean;
  mx_accepts_mail?: boolean;
  verification_mode?: string;
  [key: string]: unknown;
};

export type ReoonEvaluation = {
  leadStatus: LeadVerificationStatus;
  rawStatus: string;
  suppress: boolean;
  reason: string;
};

export type ReoonBulkCreateResponse = {
  status: string;
  task_id?: string | number;
  count_submitted?: number;
  count_duplicates_removed?: number;
  count_rejected_emails?: number;
  count_processing?: number;
  reason?: string;
};

export type ReoonBulkResultResponse = {
  task_id?: string | number;
  name?: string;
  status: string;
  count_total?: number;
  count_checked?: number;
  progress_percentage?: number;
  results?: Record<string, ReoonSingleResult>;
  reason?: string;
};

export class ReoonError extends Error {
  constructor(
    public code: string,
    public httpStatus?: number,
  ) {
    super(code);
    this.name = "ReoonError";
  }
}

const REOON_BASE_URL = "https://emailverifier.reoon.com/api/v1";
const SIMPLE_EMAIL_REGEX = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isPlausibleEmailSyntax(email: string): boolean {
  const normalized = normalizeEmail(email);
  return normalized.length > 0 && normalized.length <= 254 && SIMPLE_EMAIL_REGEX.test(normalized);
}

export function mapReoonStatusToLeadStatus(
  rawStatus: string | undefined | null,
  options: { allowRoleAccount?: boolean } = {},
): LeadVerificationStatus {
  const allowRoleAccount = options.allowRoleAccount ?? true;
  const normalized = (rawStatus || "").trim().toLowerCase();

  switch (normalized) {
    case "safe":
    case "valid":
      return "valid";
    case "role_account":
      return allowRoleAccount ? "valid" : "risky";
    case "catch_all":
    case "inbox_full":
      return "risky";
    case "invalid":
    case "disposable":
    case "temporary":
    case "disabled":
    case "spamtrap":
      return "invalid";
    default:
      return "unknown";
  }
}

/**
 * Evaluate a full Reoon Power/Bulk result object using both `status` and granular
 * boolean safety flags (`is_spamtrap`, `is_disposable`, `is_disabled`, `is_deliverable`,
 * `is_catch_all`, `has_inbox_full`).
 */
export function evaluateReoonResult(
  detail: Partial<ReoonSingleResult> | undefined | null,
  options: { allowRoleAccount?: boolean } = {},
): ReoonEvaluation {
  const allowRoleAccount = options.allowRoleAccount ?? true;
  const rawStatus = (detail?.status || "unknown").trim().toLowerCase() || "unknown";

  // Hard danger flags always override into invalid + permanent suppression.
  if (detail?.is_spamtrap === true) {
    return { leadStatus: "invalid", rawStatus, suppress: true, reason: "reoon_spamtrap" };
  }
  if (detail?.is_disposable === true) {
    return { leadStatus: "invalid", rawStatus, suppress: true, reason: "reoon_disposable" };
  }
  if (detail?.is_disabled === true) {
    return { leadStatus: "invalid", rawStatus, suppress: true, reason: "reoon_disabled" };
  }
  if (detail?.is_valid_syntax === false || detail?.mx_accepts_mail === false) {
    return { leadStatus: "invalid", rawStatus, suppress: true, reason: `reoon_${rawStatus}` };
  }

  const baseStatus = mapReoonStatusToLeadStatus(rawStatus, { allowRoleAccount });

  if (baseStatus === "invalid") {
    return { leadStatus: "invalid", rawStatus, suppress: true, reason: `reoon_${rawStatus}` };
  }

  // Guard against contradictory Power Mode flags where status looks safe/role but deliverability is explicitly false.
  if (baseStatus === "valid") {
    if (detail?.has_inbox_full === true) {
      return { leadStatus: "risky", rawStatus, suppress: false, reason: "reoon_inbox_full" };
    }
    if (detail?.is_catch_all === true) {
      return { leadStatus: "risky", rawStatus, suppress: false, reason: "reoon_catch_all" };
    }
    if (detail?.is_deliverable === false) {
      return { leadStatus: "invalid", rawStatus, suppress: true, reason: "reoon_undeliverable" };
    }
    return { leadStatus: "valid", rawStatus, suppress: false, reason: rawStatus };
  }

  if (baseStatus === "risky") {
    return { leadStatus: "risky", rawStatus, suppress: false, reason: rawStatus };
  }

  return { leadStatus: "unknown", rawStatus, suppress: false, reason: rawStatus };
}

export function totalReoonCredits(balance: ReoonBalance): number {
  const daily = Number.isFinite(balance.remaining_daily_credits) ? balance.remaining_daily_credits : 0;
  const instant = Number.isFinite(balance.remaining_instant_credits) ? balance.remaining_instant_credits : 0;
  return Math.max(0, daily) + Math.max(0, instant);
}

async function reoonFetchJson<T>(url: string, init?: RequestInit, timeoutMs = 30_000): Promise<T> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new ReoonError("reoon_http_error", response.status);
  }
  const data = (await response.json()) as T;
  return data;
}

export async function checkReoonBalance(apiKey: string): Promise<ReoonBalance> {
  const params = new URLSearchParams({ key: apiKey });
  const data = await reoonFetchJson<ReoonBalance>(`${REOON_BASE_URL}/check-account-balance/?${params}`);
  if (data.status !== "success") {
    throw new ReoonError("reoon_balance_failed");
  }
  return data;
}

export async function verifySingleEmailWithReoon(
  apiKey: string,
  email: string,
  mode: "quick" | "power" = "power",
): Promise<ReoonSingleResult> {
  const params = new URLSearchParams({
    email: normalizeEmail(email),
    key: apiKey,
    mode,
  });
  return reoonFetchJson<ReoonSingleResult>(`${REOON_BASE_URL}/verify?${params}`, undefined, 60_000);
}

export async function createReoonBulkTask(
  apiKey: string,
  emails: string[],
  name: string,
): Promise<ReoonBulkCreateResponse> {
  const normalized = [...new Set(emails.map(normalizeEmail).filter(Boolean))];
  if (normalized.length === 0) {
    throw new ReoonError("reoon_empty_batch");
  }
  const data = await reoonFetchJson<ReoonBulkCreateResponse>(
    `${REOON_BASE_URL}/create-bulk-verification-task/`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        key: apiKey,
        name,
        emails: normalized,
      }),
    },
    30_000,
  );
  if (data.status !== "success" || data.task_id === undefined || data.task_id === null) {
    throw new ReoonError(data.reason ? `reoon_bulk_create_failed:${data.reason}` : "reoon_bulk_create_failed");
  }
  return data;
}

export async function getReoonBulkTaskResult(
  apiKey: string,
  taskId: string,
): Promise<ReoonBulkResultResponse> {
  const params = new URLSearchParams({
    key: apiKey,
    task_id: taskId,
  });
  return reoonFetchJson<ReoonBulkResultResponse>(
    `${REOON_BASE_URL}/get-result-bulk-verification-task/?${params}`,
    undefined,
    30_000,
  );
}
