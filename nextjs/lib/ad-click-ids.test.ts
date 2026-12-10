import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  captureGoogleClickIds,
  captureInquiryAdClickIds,
  clearGoogleClickIds,
  extractFbclidFromFbc,
  extractInquiryAdClickIds,
  parseGoogleGclCookies,
  validateFbc,
  validateFbclid,
  validateGoogleClickId,
} from "./ad-click-ids";
import { isGoogleMeasurementGranted, parseMeasurementChoice, savedMeasurementChoice, saveMeasurementChoice } from "./google-consent";

function installMockBrowser() {
  const store = new Map<string, string>();
  const mockWindow = {
    location: { search: "" },
    __rtGoogleClickIds: undefined as { gclid?: string; gbraid?: string; wbraid?: string } | undefined,
  };
  const mockSessionStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  };
  const mockDocument = { cookie: "" };
  Object.defineProperty(globalThis, "window", { value: mockWindow, configurable: true, writable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: mockSessionStorage, configurable: true, writable: true });
  Object.defineProperty(globalThis, "document", { value: mockDocument, configurable: true, writable: true });
  return { store, mockWindow, mockDocument };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  delete (globalThis as Record<string, unknown>).window;
  delete (globalThis as Record<string, unknown>).sessionStorage;
  delete (globalThis as Record<string, unknown>).document;
});

describe("ad click ID validation and migration regex safety", () => {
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

  it("keeps all PostgreSQL regex quantifiers within DUPMAX (255) in the click ID migration", () => {
    const migrationPath = path.join(
      fileURLToPath(new URL("../", import.meta.url)),
      "supabase/migrations/202612110001_inquiry_ad_click_ids.sql",
    );
    const sql = readFileSync(migrationPath, "utf8");
    const regexLiterals = Array.from(sql.matchAll(/~\s*'([^']+)'/g), (match) => match[1]);
    expect(regexLiterals.length).toBe(5);
    for (const pattern of regexLiterals) {
      for (const boundMatch of pattern.matchAll(/\{(\d+)(?:,(\d+))?\}/g)) {
        const min = Number(boundMatch[1]);
        const max = boundMatch[2] ? Number(boundMatch[2]) : min;
        expect(min).toBeLessThanOrEqual(255);
        expect(max).toBeLessThanOrEqual(255);
      }
      // Verify the pattern compiles and matches valid click IDs.
      const compiled = new RegExp(pattern);
      expect(compiled.test(pattern.startsWith("^fb") ? "fb.1.1700000000000.Click_1-AB" : "Click_1-AB")).toBe(true);
    }
  });

  it("parses _gcl_aw and _gcl_gb cookies without mixing different click timestamps", () => {
    const olderAw = "_gcl_aw=GCL.1690000000.OlderClick";
    const newerAw = "_gcl_aw=GCL.1700000000.NewerClick";
    const newerGb = "_gcl_gb=GCL.1700000001.GbClick";
    const sameTsGb = "_gcl_gb=GCL.1700000000.GbSameTs";

    // When _gcl_gb is newer than _gcl_aw, keep only the newer click.
    expect(parseGoogleGclCookies(`${olderAw}; ${newerAw}; ${newerGb}`)).toEqual({
      gbraid: "GbClick",
    });
    // When both cookies share the exact same timestamp, keep both.
    expect(parseGoogleGclCookies(`${olderAw}; ${newerAw}; ${sameTsGb}`)).toEqual({
      gclid: "NewerClick",
      gbraid: "GbSameTs",
    });
    expect(parseGoogleGclCookies("_gcl_aw=invalid; _gcl_gb=GCL.bad.click")).toEqual({});
  });
});

describe("effective Google measurement consent", () => {
  it("uses the current choice if a storage write fails and a stale grant is still readable", () => {
    installMockBrowser();
    vi.stubGlobal("localStorage", {
      getItem: () => "granted",
      setItem: () => { throw new Error("Storage is read-only"); },
    });

    saveMeasurementChoice("denied");
    expect(savedMeasurementChoice()).toBe("denied");
  });

  it("matches regional defaults for EEA/UK/CH and honors explicit overrides", () => {
    expect(parseMeasurementChoice("granted")).toBe("granted");
    expect(parseMeasurementChoice("denied")).toBe("denied");
    expect(parseMeasurementChoice("other")).toBeNull();
    expect(parseMeasurementChoice(null)).toBeNull();

    // Default-denied opt-in regions (EEA, UK, Switzerland)
    for (const country of ["FR", "de", "GB", "CH", "NO"]) {
      expect(isGoogleMeasurementGranted(null, country), country).toBe(false);
      expect(isGoogleMeasurementGranted("granted", country), country).toBe(true);
      expect(isGoogleMeasurementGranted("denied", country), country).toBe(false);
    }
    // Non-opt-in regions default to granted unless explicitly declined
    for (const country of ["NG", "PH", "US", "ID", null, ""]) {
      expect(isGoogleMeasurementGranted(null, country), String(country)).toBe(true);
      expect(isGoogleMeasurementGranted("denied", country), String(country)).toBe(false);
    }
  });
});

it("does not capture Google or Meta click IDs for an inquiry when measurement is off", () => {
  const { store, mockWindow, mockDocument } = installMockBrowser();
  const captureMetaClick = vi.fn(() => "fb.1.1700000000000.Meta_Click");
  Object.assign(mockWindow, { __rtCaptureMetaClick: captureMetaClick });
  mockWindow.location.search = "?gclid=Google_Click&fbclid=Meta_Click";
  mockDocument.cookie = "_gcl_aw=GCL.1700000000.Previous_Click";
  vi.stubGlobal("localStorage", { getItem: () => "granted" });
  vi.stubEnv("NEXT_PUBLIC_META_ENVIRONMENT", "production");
  vi.stubEnv("NEXT_PUBLIC_ANALYTICS_ENABLED", "false");

  expect(captureInquiryAdClickIds()).toEqual({});
  expect(mockWindow.__rtGoogleClickIds).toBeUndefined();
  expect(store.size).toBe(0);
  expect(captureMetaClick).not.toHaveBeenCalled();
});

describe("captureGoogleClickIds", () => {
  it("replaces the entire Google click group atomically on a new ad click instead of mixing clicks", () => {
    const { store, mockWindow, mockDocument } = installMockBrowser();
    mockDocument.cookie = "_gcl_aw=GCL.1700000000.Cookie_Old";

    // First click with gclid
    expect(captureGoogleClickIds({ search: "?gclid=First_Gclid", consentChoice: "granted" })).toEqual({
      gclid: "First_Gclid",
    });
    expect(JSON.parse(store.get("rt-google-click-ids") ?? "{}")).toEqual({ gclid: "First_Gclid" });

    // Second landing click with wbraid must replace gclid, not merge both
    expect(captureGoogleClickIds({ search: "?wbraid=Second_Wbraid", consentChoice: "granted" })).toEqual({
      wbraid: "Second_Wbraid",
    });
    expect(mockWindow.__rtGoogleClickIds).toEqual({ wbraid: "Second_Wbraid" });
    expect(JSON.parse(store.get("rt-google-click-ids") ?? "{}")).toEqual({ wbraid: "Second_Wbraid" });

    // Subsequent internal navigation without query params keeps the latest click group without pulling stale _gcl_aw
    expect(captureGoogleClickIds({ search: "", consentChoice: "granted" })).toEqual({
      wbraid: "Second_Wbraid",
    });
  });

  it("does not write sessionStorage before explicit opt-in, and promotes to sessionStorage upon grant", () => {
    const { store } = installMockBrowser();

    expect(captureGoogleClickIds({ search: "?gclid=Pending_Click", consentChoice: null })).toEqual({
      gclid: "Pending_Click",
    });
    expect(store.has("rt-google-click-ids")).toBe(false);

    // Navigating within SPA keeps in-memory click without writing sessionStorage
    expect(captureGoogleClickIds({ search: "", consentChoice: null })).toEqual({
      gclid: "Pending_Click",
    });
    expect(store.has("rt-google-click-ids")).toBe(false);

    // Explicit grant promotes the in-memory click to sessionStorage
    expect(captureGoogleClickIds({ search: "", consentChoice: "granted" })).toEqual({
      gclid: "Pending_Click",
    });
    expect(JSON.parse(store.get("rt-google-click-ids") ?? "{}")).toEqual({ gclid: "Pending_Click" });

    // Explicit decline clears both memory and sessionStorage
    expect(captureGoogleClickIds({ search: "?gclid=Should_Ignore", consentChoice: "denied" })).toEqual({});
    expect(store.has("rt-google-click-ids")).toBe(false);
    clearGoogleClickIds();
  });

  it("falls back to _gcl cookies only when URL and session have no click IDs", () => {
    expect(captureGoogleClickIds({
      search: "?gclid=a&gclid=b",
      cookie: "_gcl_aw=GCL.1700000000.Cookie_Click",
      consentChoice: null,
    })).toEqual({
      gclid: "Cookie_Click",
    });
  });
});

describe("extractInquiryAdClickIds", () => {
  it("uses body click IDs atomically without merging stale _gcl cookies from an earlier click", () => {
    const fbc = "fb.1.1700000000000.MetaClick_1.SDK";
    expect(extractInquiryAdClickIds(
      { wbraid: "Newer_Wbraid" },
      "_gcl_aw=GCL.1700000000.Stale_Gclid; _gcl_gb=GCL.1700000000.Stale_Gbraid",
      fbc,
      { googleConsentGranted: true },
    )).toEqual({
      wbraid: "Newer_Wbraid",
      fbclid: "MetaClick_1",
      fbc,
    });
  });

  it("falls back to _gcl cookies when body has no Google click IDs and Google consent is granted", () => {
    expect(extractInquiryAdClickIds(
      {},
      "_gcl_aw=GCL.1700000000.Cookie_Gclid",
      undefined,
      { googleConsentGranted: true },
    )).toEqual({
      gclid: "Cookie_Gclid",
    });
  });

  it("never recovers Google click IDs from body or stale _gcl cookies when Google consent is not granted", () => {
    const fbc = "fb.1.1700000000000.MetaClick_1";
    expect(extractInquiryAdClickIds(
      { gclid: "Body_Gclid", wbraid: "Body_Wbraid" },
      "_gcl_aw=GCL.1700000000.Stale_Gclid; _gcl_gb=GCL.1700000001.Stale_Gbraid",
      fbc,
      { googleConsentGranted: false },
    )).toEqual({
      fbclid: "MetaClick_1",
      fbc,
    });
  });

  it("returns empty object and never throws on malformed input", () => {
    expect(extractInquiryAdClickIds({ gclid: { bad: true }, fbclid: "bad value" }, null, "bad", { googleConsentGranted: true })).toEqual({});
    expect(extractInquiryAdClickIds(null, null, undefined, { googleConsentGranted: true })).toEqual({});
  });
});
