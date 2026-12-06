import { describe, expect, it } from "vitest";
import {
  evaluateReoonResult,
  isPlausibleEmailSyntax,
  mapReoonStatusToLeadStatus,
  normalizeEmail,
  totalReoonCredits,
} from "./reoon";
import { isFatalSendError, isLeadVerificationAllowed } from "./scheduled-send";
import { GmailError, OutreachError } from "../lib/outreach/config";

describe("reoon status normalization and deep evaluation", () => {
  it("maps Reoon statuses strictly into rt_leads check constraint values", () => {
    expect(mapReoonStatusToLeadStatus("safe")).toBe("valid");
    expect(mapReoonStatusToLeadStatus("valid")).toBe("valid");
    expect(mapReoonStatusToLeadStatus("role_account")).toBe("valid");
    expect(mapReoonStatusToLeadStatus("role_account", { allowRoleAccount: false })).toBe("risky");
    expect(mapReoonStatusToLeadStatus("catch_all")).toBe("risky");
    expect(mapReoonStatusToLeadStatus("inbox_full")).toBe("risky");
    expect(mapReoonStatusToLeadStatus("invalid")).toBe("invalid");
    expect(mapReoonStatusToLeadStatus("disposable")).toBe("invalid");
    expect(mapReoonStatusToLeadStatus("spamtrap")).toBe("invalid");
    expect(mapReoonStatusToLeadStatus("disabled")).toBe("invalid");
    expect(mapReoonStatusToLeadStatus("unknown")).toBe("unknown");
    expect(mapReoonStatusToLeadStatus(undefined)).toBe("unknown");
  });

  it("uses Power Mode boolean flags to suppress traps/disposable/disabled and downgrade catch_all/full", () => {
    expect(evaluateReoonResult({ status: "safe", is_safe_to_send: true, is_deliverable: true })).toMatchObject({
      leadStatus: "valid",
      suppress: false,
    });
    expect(evaluateReoonResult({ status: "role_account", is_role_account: true, is_deliverable: true })).toMatchObject({
      leadStatus: "valid",
      suppress: false,
    });
    expect(evaluateReoonResult({ status: "safe", is_spamtrap: true })).toMatchObject({
      leadStatus: "invalid",
      suppress: true,
      reason: "reoon_spamtrap",
    });
    expect(evaluateReoonResult({ status: "safe", is_disposable: true })).toMatchObject({
      leadStatus: "invalid",
      suppress: true,
      reason: "reoon_disposable",
    });
    expect(evaluateReoonResult({ status: "role_account", is_disabled: true })).toMatchObject({
      leadStatus: "invalid",
      suppress: true,
      reason: "reoon_disabled",
    });
    expect(evaluateReoonResult({ status: "safe", is_deliverable: false })).toMatchObject({
      leadStatus: "invalid",
      suppress: true,
      reason: "reoon_undeliverable",
    });
    expect(evaluateReoonResult({ status: "catch_all", is_catch_all: true })).toMatchObject({
      leadStatus: "risky",
      suppress: false,
    });
    expect(evaluateReoonResult({ status: "inbox_full", has_inbox_full: true })).toMatchObject({
      leadStatus: "risky",
      suppress: false,
    });
    expect(evaluateReoonResult({ status: "unknown" })).toMatchObject({
      leadStatus: "unknown",
      suppress: false,
    });
  });

  it("validates email syntax locally and computes credits safely", () => {
    expect(isPlausibleEmailSyntax("buyer@example.com")).toBe(true);
    expect(isPlausibleEmailSyntax("not-an-email")).toBe(false);
    expect(isPlausibleEmailSyntax("bad@domain")).toBe(false);
    expect(normalizeEmail("  Buyer@Example.COM ")).toBe("buyer@example.com");
    expect(
      totalReoonCredits({
        api_status: "active",
        remaining_daily_credits: 20,
        remaining_instant_credits: 5143,
        status: "success",
      }),
    ).toBe(5163);
  });
});

describe("scheduled-send safety gates", () => {
  it("blocks unverified, invalid, and risky leads unless explicitly permitted", () => {
    expect(isLeadVerificationAllowed("valid", { requireVerified: true, allowRisky: false })).toEqual({ allowed: true });
    expect(isLeadVerificationAllowed("not_checked", { requireVerified: true, allowRisky: false }).allowed).toBe(false);
    expect(isLeadVerificationAllowed("invalid", { requireVerified: true, allowRisky: false })).toEqual({
      allowed: false,
      reason: "email_verification_invalid",
    });
    expect(isLeadVerificationAllowed("risky", { requireVerified: true, allowRisky: false })).toEqual({
      allowed: false,
      reason: "email_verification_risky",
    });
    expect(isLeadVerificationAllowed("risky", { requireVerified: true, allowRisky: true })).toEqual({ allowed: true });
    expect(isLeadVerificationAllowed(null, { requireVerified: false, allowRisky: false })).toEqual({ allowed: true });
  });

  it("classifies fatal vs per-message skippable send errors accurately", () => {
    expect(isFatalSendError(new OutreachError("daily_limit", 409))).toBe(true);
    expect(isFatalSendError(new OutreachError("send_unknown_reconcile_before_retry", 409))).toBe(true);
    expect(isFatalSendError(new GmailError(401, "oauth_token"))).toBe(true);
    expect(isFatalSendError(new GmailError(429, "gmail_api"))).toBe(true);
    expect(isFatalSendError(new GmailError(503, "gmail_api"))).toBe(true);

    expect(isFatalSendError(new OutreachError("inbound_review_required", 409))).toBe(false);
    expect(isFatalSendError(new OutreachError("contact_blocked", 409))).toBe(false);
    expect(isFatalSendError(new OutreachError("draft_not_sendable", 409))).toBe(false);
    expect(isFatalSendError(new GmailError(404, "gmail_api"))).toBe(false);
  });
});
