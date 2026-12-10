import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildGoogleEnhancedUserData,
  googleAdsLeadSendTo,
  normalizeGoogleEnhancedEmail,
  normalizeGoogleEnhancedPhone,
  PRODUCTION_GOOGLE_ADS_ID,
  recordGoogleAdsLeadConversion,
  resolveGoogleAdsConversionLabel,
  resolveGoogleAdsId,
} from "./google-ads";

const EVENT_ID = "6f1e2c3a-4b5d-4e6f-8a7b-9c0d1e2f3a4b";

function sha256(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

describe("Google Ads identifiers", () => {
  it("resolves default and overridden Google Ads IDs and rejects invalid values", () => {
    expect(resolveGoogleAdsId(undefined)).toBe(PRODUCTION_GOOGLE_ADS_ID);
    expect(resolveGoogleAdsId("  ")).toBe(PRODUCTION_GOOGLE_ADS_ID);
    expect(resolveGoogleAdsId(" AW-000000001 ")).toBe("AW-000000001");
    expect(resolveGoogleAdsId("AW-123;alert(1)")).toBe("");
    expect(resolveGoogleAdsId("G-854G1RXBJM")).toBe("");
  });

  it("validates optional conversion labels and builds send_to targets", () => {
    expect(resolveGoogleAdsConversionLabel(undefined)).toBe("");
    expect(resolveGoogleAdsConversionLabel("  ")).toBe("");
    expect(resolveGoogleAdsConversionLabel("AbC_123-xyZ")).toBe("AbC_123-xyZ");
    expect(resolveGoogleAdsConversionLabel("bad/label")).toBe("");
    expect(resolveGoogleAdsConversionLabel("a".repeat(65))).toBe("");

    expect(googleAdsLeadSendTo("AW-18518055702", "Lead_Label-1")).toBe("AW-18518055702/Lead_Label-1");
    expect(googleAdsLeadSendTo("AW-18518055702", "")).toBeNull();
    expect(googleAdsLeadSendTo("invalid", "Lead_Label-1")).toBeNull();
  });
});

describe("Google Enhanced Conversions normalization and hashing", () => {
  it("normalizes Gmail and standard emails per Google rules", () => {
    expect(normalizeGoogleEnhancedEmail("  Jane.Doe+Wholesale@Gmail.COM  ")).toBe("janedoe@gmail.com");
    expect(normalizeGoogleEnhancedEmail("john.smith+tag@googlemail.com")).toBe("johnsmith@googlemail.com");
    expect(normalizeGoogleEnhancedEmail("  Jane.Doe+Shop@Company.CO.UK ")).toBe("jane.doe+shop@company.co.uk");
    for (const invalid of ["", "not-an-email", "a@b", "a b@example.com", ".@gmail.com", "+alias@gmail.com"]) {
      expect(normalizeGoogleEnhancedEmail(invalid), invalid).toBeUndefined();
    }
  });

  it("normalizes explicit international phones to E.164 with leading plus without guessing country codes", () => {
    for (const phone of ["+1 (650) 555-1212", "  +16505551212 ", "0016505551212", "00 1 650 555 1212"]) {
      expect(normalizeGoogleEnhancedPhone(phone), phone).toBe("+16505551212");
    }
    expect(normalizeGoogleEnhancedPhone("+٩٧١٥٠١٢٣٤٥٦٧")).toBe("+971501234567");
    expect(normalizeGoogleEnhancedPhone("۰۰۹۷۱۵۰۱۲۳۴۵۶۷")).toBe("+971501234567");
    for (const invalid of ["", "08031234567", "8613800138000", "+0123456789", "+12345", "+1234567890123456", "+16505551212 ext 1"]) {
      expect(normalizeGoogleEnhancedPhone(invalid), invalid).toBeUndefined();
    }
  });

  it("hashes email and E.164 phone without exposing plaintext", async () => {
    const userData = await buildGoogleEnhancedUserData({
      email: "  Jane.Doe+Lead@gmail.com ",
      whatsapp: "+1 (650) 555-1212",
    });
    expect(userData).toEqual({
      sha256_email_address: sha256("janedoe@gmail.com"),
      sha256_phone_number: sha256("+16505551212"),
    });
    expect(JSON.stringify(userData)).not.toContain("janedoe");
    expect(JSON.stringify(userData)).not.toContain("6505551212");

    const emailOnly = await buildGoogleEnhancedUserData({
      email: "buyer@example.com",
      whatsapp: "08031234567",
    });
    expect(emailOnly).toEqual({
      sha256_email_address: sha256("buyer@example.com"),
    });
    expect(emailOnly).not.toHaveProperty("sha256_phone_number");
  });
});

describe("recordGoogleAdsLeadConversion", () => {
  it("does nothing when conversion label is unconfigured or invalid", async () => {
    const gtag = vi.fn();
    expect(await recordGoogleAdsLeadConversion({
      gtag,
      adsId: PRODUCTION_GOOGLE_ADS_ID,
      conversionLabel: "",
      eventId: EVENT_ID,
      email: "buyer@example.com",
      whatsapp: "+16505551212",
      allowUserData: true,
    })).toBe(false);
    expect(gtag).not.toHaveBeenCalled();
  });

  it("sets pre-hashed user_data, fires native conversion with transaction_id, and clears user_data", async () => {
    const gtag = vi.fn();
    expect(await recordGoogleAdsLeadConversion({
      gtag,
      adsId: "AW-18518055702",
      conversionLabel: "LeadLabel_01",
      eventId: EVENT_ID,
      email: "Buyer.Test+Ads@gmail.com",
      whatsapp: "+1 (650) 555-1212",
      allowUserData: true,
    })).toBe(true);

    expect(gtag.mock.calls).toEqual([
      ["set", "user_data", {
        sha256_email_address: sha256("buyertest@gmail.com"),
        sha256_phone_number: sha256("+16505551212"),
      }],
      ["event", "conversion", {
        send_to: "AW-18518055702/LeadLabel_01",
        transaction_id: EVENT_ID,
      }],
      ["set", "user_data", {}],
    ]);
    const serialized = JSON.stringify(gtag.mock.calls);
    expect(serialized).not.toContain("Buyer.Test");
    expect(serialized).not.toContain("gmail.com");
    expect(serialized).not.toContain("6505551212");
  });

  it("withholds user_data when measurement consent is denied while keeping conversion modeling signal", async () => {
    const gtag = vi.fn();
    expect(await recordGoogleAdsLeadConversion({
      gtag,
      adsId: "AW-18518055702",
      conversionLabel: "LeadLabel_01",
      eventId: EVENT_ID,
      email: "buyer@example.com",
      whatsapp: "+16505551212",
      allowUserData: false,
    })).toBe(true);

    expect(gtag.mock.calls).toEqual([
      ["event", "conversion", {
        send_to: "AW-18518055702/LeadLabel_01",
        transaction_id: EVENT_ID,
      }],
    ]);
  });
});
