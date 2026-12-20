import { describe, expect, it } from "vitest";
import { channel, clickRow, landing, salesLink } from "./whatsapp-reference";

const sales = new URL("https://wa.me/8617279444062?text=Hola%20%26%20gracias");
const visit = landing(new URL("https://www.realismthrift.com/es/used-brand-clothes?gclid=abc123&utm_term=ropa+de+marca&email=a%40example.org"));

describe("WhatsApp attribution", () => {
  it("keeps the original greeting and gives each activation a distinct opaque ID", () => {
    const a = salesLink(sales, "Hi", visit.tags)!;
    const b = salesLink(sales, "Hi", visit.tags)!;
    expect(a.reference).not.toBe(b.reference);
    expect(a.reference).toMatch(/^GAD-[A-Z2-9]{12}$/);
    expect(new URL(a.href).searchParams.get("text")).toBe("Hola & gracias\n\nRef: " + a.reference);
    expect(a.href).not.toContain("abc123");
    expect(salesLink(new URL("https://wa.me/?text=share"), "Hi", {})).toBeUndefined();
    expect(salesLink(new URL("https://wa.me/123"), "Hi", {})).toBeUndefined();
  });

  it("accepts only known fields and never treats a click as a lead", () => {
    const row = clickRow({ ...visit.tags, reference: "GAD-23456789ABCD", placement: "footer",
      landing_path: visit.landing_path, page_path: "/contact-us?email=private", message: "private" });
    expect(row).toEqual({ reference: "GAD-23456789ABCD", placement: "footer", source: "google_ads",
      gclid: "abc123", utm_term: "ropa de marca", landing_path: "/es/used-brand-clothes", page_path: null });
    expect(clickRow({ reference: "GAD-23456789ABCD", placement: "footer" })).toBeNull();
    expect(clickRow({ reference: "WEB-23456789ABCD", placement: "other" })).toBeNull();
  });

  it("rejects duplicate IDs, raw templates and contact values", () => {
    expect(landing(new URL("https://example.org/?gclid=a&gclid=b&utm_term={keyword}&utm_source=a@b.com")).tags).toEqual({});
    expect(channel({ fbclid: "test" })).toBe("META");
    expect(channel({ utm_source: "google", utm_medium: "cpc" })).toBe("GAD");
    expect(channel({ utm_source: "google", utm_medium: "organic" })).toBe("WEB");
  });
});
