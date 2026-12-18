import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    // Smoke browsers must not deliver PageView or Lead hits to the production pixel.
    launchOptions: {
      args: ["--host-resolver-rules=MAP connect.facebook.net 127.0.0.1, MAP www.facebook.com 127.0.0.1, MAP *.tiktok.com 127.0.0.1"],
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile-chromium",
      use: { ...devices["Pixel 7"] },
    },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        // CI already built the app; exercise production cache headers and routing.
        command: process.env.CI ? "pnpm start" : "pnpm dev",
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
        env: {
          // Exercise production Meta behavior with all event transports intercepted.
          VERCEL_ENV: "production",
          NEXT_PUBLIC_ANALYTICS_ENABLED: process.env.NEXT_PUBLIC_ANALYTICS_ENABLED || "true",
          NEXT_PUBLIC_GA_ID: process.env.NEXT_PUBLIC_GA_ID || "G-TEST000001",
          NEXT_PUBLIC_GOOGLE_ADS_ID: process.env.NEXT_PUBLIC_GOOGLE_ADS_ID || "AW-000000001",
          NEXT_PUBLIC_FB_PIXEL_ID: process.env.NEXT_PUBLIC_FB_PIXEL_ID || "1661409812003549",
          NEXT_PUBLIC_TIKTOK_PIXEL_ID: "TEST0000000000000000",
          TIKTOK_EVENTS_API_ACCESS_TOKEN: "",
        },
      },
});
