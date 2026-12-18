import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sendTikTokLead } from "./tiktok-events";
import { tikTokPixelBaseCode } from "./tiktok-pixel";

const input = {
  eventId: "9f74ef80-02ec-4f5c-9009-dfe01a6bf9d8",
  eventTime: 1790000000,
  pageUrl: "https://www.realismthrift.com/fr/contact-us?email=private#details",
  clientIp: "unknown",
  userAgent: "Test Browser",
  cookieHeader: "_ttp=private@example.com; ttclid=bad%20value; _fbp=private",
};
const transport = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", transport.mockReset());
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_ANALYTICS_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_TIKTOK_PIXEL_ID", "TEST0000000000000000");
  vi.stubEnv("TIKTOK_EVENTS_API_ACCESS_TOKEN", "test-token");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  ["VERCEL_ENV", "preview"],
  ["VERCEL_ENV", "development"],
  ["NEXT_PUBLIC_ANALYTICS_ENABLED", "false"],
  ["TIKTOK_EVENTS_API_ACCESS_TOKEN", " "],
  ["NEXT_PUBLIC_TIKTOK_PIXEL_ID", ""],
  ["NEXT_PUBLIC_TIKTOK_PIXEL_ID", "invalid"],
])("skips TikTok with %s=%s", async (key, value) => {
  vi.stubEnv(key, value);
  await sendTikTokLead(input);
  expect(transport).not.toHaveBeenCalled();
});

it("rejects script injection, arbitrary event IDs and private pages", async () => {
  expect(tikTokPixelBaseCode("</script><script>")).toBe("");
  await sendTikTokLead({ ...input, eventId: "not-an-id" });
  await sendTikTokLead({ ...input, pageUrl: "https://www.realismthrift.com/email-preferences" });
  expect(transport).not.toHaveBeenCalled();
});

it("filters technical data and logs only numeric API errors, even on HTTP 200", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  transport.mockResolvedValue(Response.json({ code: 40001, message: "private" }));
  await sendTikTokLead(input);
  const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
  expect(body.data[0].user).toEqual({ user_agent: "Test Browser" });
  expect(body.data[0].page).toEqual({ url: "https://www.realismthrift.com/fr/contact-us" });
  expect(log).toHaveBeenCalledExactlyOnceWith("TikTok Events API Lead rejected", { status: 200, code: 40001 });
});

it("contains delivery failures without disclosing secrets", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  transport.mockRejectedValue(new Error("test-token"));
  await sendTikTokLead(input);
  expect(log).toHaveBeenCalledExactlyOnceWith("TikTok Events API Lead delivery failed");
});
