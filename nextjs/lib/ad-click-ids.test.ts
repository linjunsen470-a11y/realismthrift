import { describe, expect, it } from "vitest";
import {
  captureGoogleClickIds,
  extractFbclidFromFbc,
  extractInquiryAdClickIds,
  parseGoogleGclCookies,
  validateFbc,
  validateFbclid,
  validateGoogleClickId,
} from "./ad-click-ids";

describe("ad click ID validation", () => {
  it("validates Google and Meta click IDs and rejects unsafe values", () => {
    expect(validateGoogleClickId("TeSt_012-AB")).toBe("TeSt_012-AB");
    expect(validateFbclid("Real_Ad-Click")).toBe("Real_Ad-Click");
    for (const invalid of ["", null, 123, {}, "bad;Path=/", "buyer@example.com", "a".repeat(1025)]) {
      expect(validateGoogleClickId(invalid)).toBeUndefined();
      expect(validateFbclid(invalid)).toBeUndefined();
    }
  });

  it("validates fbc and extracts fbclid including SDK appendix", () => {
    const now = 1_700_000_000_000;
    expect(validateFbc("fb.1.1700000000000.RealClick", now)).toBe("fb.1.1700000000000.RealClick");
    expect(extractFbclidFromFbc("fb.1.1700000000000.RealClick", now)).toBe("RealClick");
    expect(extractFbclidFromFbc("fb.1.1700000000000.RealClick.SDK", now)).toBe("RealClick");
    expect(extractFbclidFromFbc("fb.1.9999999999999.Future", now)).toBeUndefined();
    expect(validateFbc("fb.1.1700000000000.bad value", now)).toBeUndefined();
  });

  it("parses _gcl_aw and _gcl_gb cookies and picks the newest timestamp", () => {
    const older = "_gcl_aw=GCL.1690000000.OlderClick";
    const newer = "_gcl_aw=GCL.1700000000.NewerClick";
    for (const header of [`${older}; ${newer}; _gcl_gb=GCL.1700000001.GbClick`, `${newer}; ${older}; _gcl_gb=GCL.1700000001.GbClick`]) {
      expect(parseGoogleGclCookies(header)).toEqual({
        gclid: "NewerClick",
        gbraid: "GbClick",
      });
    }
    expect(parseGoogleGclCookies("_gcl_aw=invalid; _gcl_gb=GCL.bad.click")).toEqual({});
  });
});

describe("captureGoogleClickIds", () => {
  it("captures unique URL click IDs and falls back to _gcl cookies", () => {
    expect(captureGoogleClickIds({
      search: "?gclid=Url_Click-1&wbraid=Wb_1&utm_source=google",
      cookie: "_gcl_aw=GCL.1700000000.Cookie_Click; _gcl_gb=GCL.1700000000.Gb_Cookie",
      consentChoice: "granted",
    })).toEqual({
      gclid: "Url_Click-1",
      gbraid: "Gb_Cookie",
      wbraid: "Wb_1",
    });

    // Reject duplicate query parameters while keeping valid fallback cookie.
    expect(captureGoogleClickIds({
      search: "?gclid=a&gclid=b",
      cookie: "_gcl_aw=GCL.1700000000.Cookie_Click",
      consentChoice: null,
    })).toEqual({
      gclid: "Cookie_Click",
    });
  });

  it("withholds Google click IDs when measurement consent is denied", () => {
    expect(captureGoogleClickIds({
      search: "?gclid=Url_Click-1&gbraid=Gb_1&wbraid=Wb_1",
      cookie: "_gcl_aw=GCL.1700000000.Cookie_Click",
      consentChoice: "denied",
    })).toEqual({});
  });
});

describe("extractInquiryAdClickIds", () => {
  it("extracts validated body click IDs, cookie fallbacks, and fbclid from resolved fbc", () => {
    const fbc = "fb.1.1700000000000.MetaClick_1.SDK";
    expect(extractInquiryAdClickIds(
      { gclid: "GoogleClick_1", wbraid: "WbClick_1" },
      "_gcl_aw=GCL.1700000000.OldCookie; _gcl_gb=GCL.1700000000.GbCookie",
      fbc,
    )).toEqual({
      gclid: "GoogleClick_1",
      gbraid: "GbCookie",
      wbraid: "WbClick_1",
      fbclid: "MetaClick_1",
      fbc,
    });
  });

  it("returns empty object and never throws on malformed input", () => {
    expect(extractInquiryAdClickIds({ gclid: { bad: true }, fbclid: "bad value" }, null, "bad")).toEqual({});
    expect(extractInquiryAdClickIds(null, null)).toEqual({});
  });
});
