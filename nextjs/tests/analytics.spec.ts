import { expect, test, type Page } from "@playwright/test";

const META_LEAD_EVENT_ID = "6f1e2c3a-4b5d-4e6f-8a7b-9c0d1e2f3a4b";

async function analyticsCommands(page: Page) {
  return page.evaluate(() => (window.dataLayer ?? []).map(command => Array.from(command as ArrayLike<unknown>)));
}

async function pageViews(page: Page) {
  return (await analyticsCommands(page)).filter(command => command[0] === "event" && command[1] === "page_view");
}

async function metaCommands(page: Page) {
  return page.evaluate(() => (window.fbq?.queue ?? []).map(command => Array.from(command as ArrayLike<unknown>)));
}

async function tikTokCommands(page: Page) {
  return page.evaluate(() => Array.isArray(window.ttq) ? Array.from(window.ttq) : []);
}

async function metaPageViews(page: Page) {
  return (await metaCommands(page)).filter(command => command[0] === "track" && command[1] === "PageView");
}

async function metaLeads(page: Page) {
  return (await metaCommands(page)).filter(command => command[0] === "track" && command[1] === "Lead");
}

async function metaContentViews(page: Page) {
  return (await metaCommands(page)).filter(command => command[0] === "track" && command[1] === "ViewContent");
}

test.beforeEach(async ({ page }) => {
  // Exercise our real bootstrap and navigation without sending live events.
  await page.route("https://analytics.tiktok.com/**", route => route.fulfill({
    contentType: "application/javascript",
    body: "/* TikTok transport intercepted. */",
  }));
  await page.route("https://www.googletagmanager.com/**", route => route.fulfill({
    contentType: "application/javascript",
    body: "/* GA4 transport intercepted by the regression test. */",
  }));
  await page.route(/https:\/\/[^/]*google-analytics\.com\//, route => route.fulfill({ status: 204 }));
  await page.route("https://connect.facebook.net/**", route => route.fulfill({
    contentType: "application/javascript",
    body: "/* Meta Pixel transport intercepted by the regression test. */",
  }));
  await page.route(/https:\/\/www\.facebook\.com\/tr\/?/, route => route.fulfill({ status: 204, body: "" }));
  await page.route("**/api/send", route => route.fulfill({
    json: { ok: true, message: "Inquiry received.", event_id: META_LEAD_EVENT_ID },
  }));
});

function cspDirective(csp: string, name: string) {
  return csp.split(";").map(part => part.trim()).find(part => part === name || part.startsWith(`${name} `)) ?? "";
}

function documentHead(html: string) {
  const end = html.toLowerCase().indexOf("</head>");
  return end === -1 ? html : html.slice(0, end);
}

test("first visit and client navigation record page views with basic analytics enabled", async ({ page, isMobile }) => {
  const pixelScript = page.waitForRequest("https://connect.facebook.net/**");
  const tikTokScript = page.waitForRequest("https://analytics.tiktok.com/i18n/pixel/events.js?**");
  const response = await page.goto("/?email=private%40example.invalid");
  const html = await response?.text() ?? "";
  const head = documentHead(html);
  expect(head).toContain('id="meta-pixel"');
  expect(head).toContain('id="tiktok-pixel"');
  expect((await tikTokScript).url()).toBe("https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=TEST0000000000000000&lib=ttq");
  expect(await tikTokCommands(page)).toEqual([["page"]]);
  expect(head).toContain("https://connect.facebook.net/en_US/fbevents.js");
  expect(head).toContain("fbq('init', '1661409812003549')");
  expect(head).toContain("fbq('track', 'PageView')");
  expect(head).toContain("https://www.facebook.com/tr?id=1661409812003549");
  expect(head).not.toContain("__next_s");
  await pixelScript;
  const csp = response?.headers()["content-security-policy"] ?? "";
  for (const directive of ["script-src", "connect-src", "img-src"]) {
    expect(cspDirective(csp, directive)).toContain("https://analytics.tiktok.com");
  }
  expect(cspDirective(csp, "script-src")).toContain("https://connect.facebook.net");
  expect(cspDirective(csp, "img-src")).toContain("https://www.facebook.com");
  expect(cspDirective(csp, "connect-src")).toContain("https://www.facebook.com");
  expect(cspDirective(csp, "connect-src")).toContain("https://connect.facebook.net");
  expect(csp).not.toContain("*.facebook.net");
  expect(csp).not.toContain("*.facebook.com");
  await expect.poll(() => pageViews(page)).toHaveLength(1);
  await expect.poll(() => metaPageViews(page)).toHaveLength(1);

  const commands = await analyticsCommands(page);
  expect(commands[0]).toEqual(["consent", "default", {
    analytics_storage: "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    region: expect.arrayContaining(["FR", "DE", "IS", "NO", "LI", "GB", "CH"]),
  }]);
  expect((commands[0][2] as { region: string[] }).region).toHaveLength(32);
  expect(commands[1]).toEqual(["consent", "default", {
    analytics_storage: "granted",
    ad_storage: "granted",
    ad_user_data: "granted",
    ad_personalization: "denied",
  }]);
  const configuration = commands.find(command => command[0] === "config");
  const adsId = process.env.NEXT_PUBLIC_GOOGLE_ADS_ID || "AW-000000001";
  expect(commands.filter(command => command[0] === "config" && command[1] === adsId)).toHaveLength(1);
  expect(commands).toContainEqual(["set", "ads_data_redaction", true]);
  expect(commands).toContainEqual(["set", "url_passthrough", true]);
  await expect(page.locator('script[src*="googletagmanager.com/gtag/js"]')).toHaveCount(1);
  expect(cspDirective(csp, "connect-src")).toContain("https://www.googleadservices.com");
  expect(configuration?.[1]).toMatch(/^G-/);
  expect(configuration?.[2]).toMatchObject({
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  const firstView = (await pageViews(page))[0][2] as Record<string, string>;
  expect(firstView.page_path).toBe("/");
  expect(firstView.page_location).not.toContain("?");
  expect(firstView.send_to).toBe(configuration?.[1]);

  const pixel = await metaCommands(page);
  expect(pixel.find(command => command[0] === "set")).toEqual(["set", "autoConfig", false, "1661409812003549"]);
  expect(pixel.find(command => command[0] === "init")).toEqual(["init", "1661409812003549"]);
  expect(JSON.stringify(pixel)).not.toContain("private");
  expect(JSON.stringify(pixel)).not.toContain("example.invalid");
  await expect(page.locator("#meta-pixel, #meta-pixel-lib")).toHaveCount(2);
  expect(await page.content()).toContain("https://www.facebook.com/tr?id=1661409812003549");

  // A retained marker proves this is Next.js client navigation, not a fresh document.
  await page.evaluate(() => { document.documentElement.dataset.analyticsTest = "retained"; });
  if (isMobile) await page.getByRole("button", { name: "Toggle navigation" }).click();
  await page.locator("header").getByRole("link", { name: "About Us", exact: true }).click();
  await expect(page).toHaveURL(/\/about-us$/);
  await expect.poll(() => pageViews(page)).toHaveLength(2);
  await expect.poll(() => metaPageViews(page)).toHaveLength(2);
  await expect(page.locator("html")).toHaveAttribute("data-analytics-test", "retained");
  expect((await pageViews(page))[1][2]).toMatchObject({ page_path: "/about-us" });

  await page.goBack();
  await expect.poll(() => pageViews(page)).toHaveLength(3);
  await expect.poll(() => metaPageViews(page)).toHaveLength(3);
  expect((await pageViews(page))[2][2]).toMatchObject({ page_path: "/" });
  expect((await analyticsCommands(page)).filter(command => command[0] === "config").map(command => command[1])).toEqual([configuration?.[1], adsId]);
  expect((await metaCommands(page)).filter(command => command[0] === "init")).toHaveLength(1);
  // TikTok observes history changes itself. Do not enqueue a second manual page().
  expect(await tikTokCommands(page)).toEqual([["page"]]);
  expect(await metaContentViews(page)).toHaveLength(0);
});

test("Meta records product views on direct visits and client navigation", async ({ page }) => {
  await page.goto("/fr/used-brand-shoes?email=private%40example.invalid");
  const shoes = ["track", "ViewContent", { content_name: "Used Brand Shoes" }];
  const clothes = ["track", "ViewContent", { content_name: "Used Brand Clothes" }];
  const bags = ["track", "ViewContent", { content_name: "Used Brand Bags" }];
  await expect.poll(() => metaContentViews(page)).toEqual([shoes]);
  await expect.poll(() => metaPageViews(page)).toHaveLength(1);

  await page.evaluate(() => window.history.pushState(null, "", "?utm_source=newsletter"));
  await expect.poll(async () => JSON.stringify(await analyticsCommands(page))).toContain('"campaign_source":"newsletter"');
  expect(await metaContentViews(page)).toEqual([shoes]);

  await page.locator('main a[href="/fr/used-brand-clothes"]').first().click();
  await expect(page).toHaveURL(/\/fr\/used-brand-clothes$/);
  await expect.poll(() => metaContentViews(page)).toEqual([shoes, clothes]);
  await expect.poll(() => metaPageViews(page)).toHaveLength(2);

  await page.locator('main a[href="/fr/used-brand-bag"]').first().click();
  await expect(page).toHaveURL(/\/fr\/used-brand-bag$/);
  await expect.poll(() => metaContentViews(page)).toEqual([shoes, clothes, bags]);
  await expect.poll(() => metaPageViews(page)).toHaveLength(3);

  await page.goBack();
  await expect(page).toHaveURL(/\/fr\/used-brand-clothes$/);
  await expect.poll(() => metaContentViews(page)).toEqual([shoes, clothes, bags, clothes]);
  expect(await metaLeads(page)).toHaveLength(0);
});

test("a delayed Google script does not lose the first page view or a successful inquiry", async ({ page }) => {
  let releaseScript!: () => void;
  const scriptGate = new Promise<void>(resolve => { releaseScript = resolve; });
  await page.route("https://www.googletagmanager.com/**", async route => {
    await scriptGate;
    await route.fulfill({ contentType: "application/javascript", body: "/* delayed GA4 transport */" });
  });
  try {
    await page.goto("/contact-us?gclid=TeSt_012-AB&token=private-token", { waitUntil: "domcontentloaded" });
    await expect.poll(() => pageViews(page)).toHaveLength(1);
    const form = page.locator("form.rt-inquiry-form");
    await form.getByLabel("Your Name *").fill("Private Analytics Test");
    await form.getByLabel("Your Email *").fill("private@example.invalid");
    await form.getByLabel("Your WhatsApp *").fill("+1 555 0199");
    await form.getByLabel("Your Country").fill("private-country-free-text");
    await form.getByRole("button", { name: "SEND INQUIRY NOW" }).click();
    await expect(page.getByRole("heading", { name: "Inquiry Received" })).toBeVisible();
    const commands = await analyticsCommands(page);
    const landing = new URL("/contact-us?gclid=TeSt_012-AB", page.url()).href;
    expect(commands.slice(0, commands.findIndex(command => command[0] === "config"))).toContainEqual([
      "set", expect.objectContaining({ page_location: landing }),
    ]);
    expect((await pageViews(page))[0][2]).toMatchObject({ page_location: landing });
    const leads = commands.filter(command => command[0] === "event" && command[1] === "generate_lead");
    expect(leads).toHaveLength(1);
    expect(leads[0][2]).toMatchObject({ send_to: expect.stringMatching(/^G-/) });
    expect(commands.filter(command => command[1] === "conversion")).toHaveLength(0);
    expect(leads[0][2]).toMatchObject({ form_name: "wholesale_inquiry", page_path: "/contact-us" });
    expect(leads[0][2]).not.toHaveProperty("country");
    const pixelLeads = await metaLeads(page);
    expect(pixelLeads).toHaveLength(1);
    expect(pixelLeads[0][2]).toEqual({ content_name: "wholesale_inquiry", content_category: "not_specified" });
    expect(pixelLeads[0][3]).toEqual({ eventID: META_LEAD_EVENT_ID });
    const serialized = JSON.stringify({ ga: commands, meta: await metaCommands(page) });
    for (const privateValue of ["Private Analytics Test", "private@example.invalid", "+1 555 0199", "private-token", "private-country-free-text"]) {
      expect(serialized).not.toContain(privateValue);
    }
  } finally {
    releaseScript();
  }
});

test("email preference pages do not initialize analytics", async ({ page }) => {
  const response = await page.goto("/email-preferences/resubscribe?token=private-token");
  const html = await response?.text() ?? "";
  expect(html).not.toContain("fbq(");
  expect(html).not.toContain("analytics.tiktok.com");
  expect(await tikTokCommands(page)).toEqual([]);
  expect(html).not.toContain("connect.facebook.net");
  expect(html).not.toContain("fbevents");
  expect(html).not.toContain("facebook.com/tr");
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(page.locator('script[src*="googletagmanager"], #google-analytics, #meta-pixel, #meta-pixel-lib, script[src*="facebook.net"]')).toHaveCount(0);
  expect(await page.content()).not.toContain("facebook.com/tr");
  expect(await analyticsCommands(page)).toEqual([]);
  expect(await metaCommands(page)).toEqual([]);
});

test("privacy policy discloses the Meta Pixel and does not deny using it", async ({ page }) => {
  await page.goto("/privacy-policy");
  await expect(page.getByRole("heading", { name: "Analytics and Advertising Measurement" })).toBeVisible();
  await expect(page.getByText(/We use the TikTok Pixel/)).toBeVisible();
  const text = await page.locator("main").innerText();
  expect(text).toContain("Meta Pixel");
  expect(text).toContain("PageView");
  expect(text).toContain("Lead");
  expect(text).toContain("product pages");
  expect(text).toContain("sales WhatsApp, email, or phone links");
  expect(text).toContain("SHA-256 hash");
  expect(text).toContain("international WhatsApp number");
  expect(text).toContain("Google Ads");
  expect(text).not.toContain("do not use Google Ads");
  expect(text).toContain("European Economic Area");
  await expect(page.getByRole("button", { name: "Decline measurement" })).toBeVisible();
});

test("a visitor can grant, revisit the footer settings and withdraw before the next config", async ({ page }) => {
  await page.goto("/contact-us");
  await page.getByRole("button", { name: "Allow measurement" }).click();
  await expect(page.locator("#google-measurement")).toHaveCount(0);
  const update = (value: string) => ["consent", "update", {
    analytics_storage: value, ad_storage: value, ad_user_data: value, ad_personalization: "denied",
  }];
  expect(await analyticsCommands(page)).toContainEqual(update("granted"));
  await page.locator("footer").getByRole("link", { name: "Google measurement settings" }).click();
  await expect(page.getByRole("button", { name: "Allow measurement" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Decline measurement" }).click();
  expect(await analyticsCommands(page)).toContainEqual(update("denied"));
  await page.reload();
  await expect(page.getByRole("button", { name: "Decline measurement" })).toHaveAttribute("aria-pressed", "true");
  const commands = await analyticsCommands(page);
  expect(commands.slice(0, commands.findIndex(command => command[0] === "config"))).toContainEqual(update("denied"));
});

test("a real landing fbclid survives page navigation and reaches the inquiry request with the SDK blocked", async ({ page, context }) => {
  await page.goto("/?fbclid=Audit_Real-Click");
  const cookie = (await context.cookies()).find(cookie => cookie.name === "_fbc");
  expect(cookie?.value).toMatch(/^fb\.1\.\d{13}\.Audit_Real-Click$/);
  expect(cookie?.path).toBe("/");
  expect(cookie?.sameSite).toBe("Lax");

  await page.goto("/contact-us");
  expect((await context.cookies()).find(cookie => cookie.name === "_fbc")?.value).toBe(cookie?.value);
  const form = page.locator("form.rt-inquiry-form");
  await expect(form).toContainText("when valid, your international WhatsApp number in hashed form with Meta");
  await expect(form.getByLabel("Your WhatsApp *")).toHaveAccessibleDescription(/include your country code/);
  await form.getByLabel("Your Name *").fill("Private Analytics Test");
  await form.getByLabel("Your Email *").fill("private@example.invalid");
  await form.getByLabel("Your WhatsApp *").fill("+1 555 0199");
  const requestPromise = page.waitForRequest(request => new URL(request.url()).pathname === "/api/send");
  await form.getByRole("button", { name: "SEND INQUIRY NOW" }).click();
  const request = await requestPromise;
  expect((await request.allHeaders()).cookie).toContain(`_fbc=${cookie?.value}`);
  expect(request.postDataJSON().metaFbc).toBe(cookie?.value);
  await expect(page.getByRole("heading", { name: "Inquiry Received" })).toBeVisible();
  expect(JSON.stringify(await metaCommands(page))).not.toContain("private@example.invalid");
});

test("a landing gclid survives SPA navigation without writing sessionStorage before opt-in, replaces on new clicks, and respects measurement decline", async ({ page, isMobile }) => {
  await page.goto("/?gclid=Google_Landing-Click_1&fbclid=Meta_Landing-Click_1");
  // Before explicit opt-in, sessionStorage must not be written (respects default-denied opt-in regions).
  expect(await page.evaluate(() => sessionStorage.getItem("rt-google-click-ids"))).toBeNull();

  if (isMobile) await page.getByRole("button", { name: "Toggle navigation" }).click();
  await page.locator("header").getByRole("link", { name: "Contact Us", exact: true }).click();
  await expect(page).toHaveURL(/\/contact-us$/);

  const form = page.locator("form.rt-inquiry-form");
  await form.getByLabel("Your Name *").fill("Private Analytics Test");
  await form.getByLabel("Your Email *").fill("private@example.invalid");
  await form.getByLabel("Your WhatsApp *").fill("+1 555 0199");
  const requestPromise = page.waitForRequest(request => new URL(request.url()).pathname === "/api/send");
  await form.getByRole("button", { name: "SEND INQUIRY NOW" }).click();
  const payload = (await requestPromise).postDataJSON();
  expect(payload.gclid).toBe("Google_Landing-Click_1");
  expect(payload.googleMeasurementChoice).toBeNull();
  expect(payload.metaFbc).toMatch(/^fb\.1\.\d{13}\.Meta_Landing-Click_1$/);
  await expect(page.getByRole("heading", { name: "Inquiry Received" })).toBeVisible();

  const commands = await analyticsCommands(page);
  const lead = commands.find(command => command[0] === "event" && command[1] === "generate_lead");
  expect(JSON.stringify(lead)).not.toContain("Google_Landing-Click_1");
  expect(JSON.stringify(lead)).not.toContain("Meta_Landing-Click_1");
  expect(JSON.stringify(await metaCommands(page))).not.toContain("Google_Landing-Click_1");

  // Explicit Allow writes sessionStorage; a newer landing wbraid replaces prior gclid atomically.
  await page.goto("/contact-us?gclid=Old_Click");
  await page.getByRole("button", { name: "Allow measurement" }).click();
  expect(await page.evaluate(() => sessionStorage.getItem("rt-google-click-ids"))).toContain("Old_Click");
  await page.goto("/?wbraid=New_Wbraid_Click");
  await page.goto("/contact-us");
  await form.getByLabel("Your Name *").fill("Private Analytics Test");
  await form.getByLabel("Your Email *").fill("private@example.invalid");
  await form.getByLabel("Your WhatsApp *").fill("+1 555 0199");
  const replacedRequestPromise = page.waitForRequest(req => new URL(req.url()).pathname === "/api/send");
  await form.getByRole("button", { name: "SEND INQUIRY NOW" }).click();
  const replacedPayload = (await replacedRequestPromise).postDataJSON();
  expect(replacedPayload.wbraid).toBe("New_Wbraid_Click");
  expect(replacedPayload.gclid).toBeUndefined();
  expect(replacedPayload.googleMeasurementChoice).toBe("granted");

  // Declining Google measurement clears session click IDs and tells the server not to use _gcl cookies.
  await page.goto("/privacy-policy");
  await page.getByRole("button", { name: "Decline measurement" }).click();
  expect(await page.evaluate(() => sessionStorage.getItem("rt-google-click-ids"))).toBeNull();
  await page.goto("/contact-us");
  await form.getByLabel("Your Name *").fill("Private Analytics Test");
  await form.getByLabel("Your Email *").fill("private@example.invalid");
  await form.getByLabel("Your WhatsApp *").fill("+1 555 0199");
  const declinedRequestPromise = page.waitForRequest(req => new URL(req.url()).pathname === "/api/send");
  await form.getByRole("button", { name: "SEND INQUIRY NOW" }).click();
  const declinedPayload = (await declinedRequestPromise).postDataJSON();
  expect(declinedPayload.gclid).toBeUndefined();
  expect(declinedPayload.wbraid).toBeUndefined();
  expect(declinedPayload.googleMeasurementChoice).toBe("denied");
});

test("declining measurement still withholds Google click IDs when localStorage is blocked", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("Storage is unavailable", "SecurityError"); },
    });
  });
  await page.goto("/contact-us?gclid=Landing_Click");
  await page.evaluate(() => { document.cookie = "_gcl_aw=GCL.1700000000.Previous_Click; Path=/"; });
  await page.getByRole("button", { name: "Decline measurement" }).click();
  expect(await analyticsCommands(page)).toContainEqual([
    "consent", "update", expect.objectContaining({ ad_storage: "denied", ad_user_data: "denied" }),
  ]);

  const form = page.locator("form.rt-inquiry-form");
  await form.getByLabel("Your Name *").fill("Private Analytics Test");
  await form.getByLabel("Your Email *").fill("private@example.invalid");
  await form.getByLabel("Your WhatsApp *").fill("+1 555 0199");
  const submission = page.waitForRequest(request => new URL(request.url()).pathname === "/api/send");
  await form.getByRole("button", { name: "SEND INQUIRY NOW" }).click();
  const request = await submission;
  expect((await request.allHeaders()).cookie).toContain("_gcl_aw=GCL.1700000000.Previous_Click");
  const payload = request.postDataJSON();
  expect(payload.googleMeasurementChoice).toBe("denied");
  expect(payload).not.toHaveProperty("gclid");
  await expect(page.getByRole("heading", { name: "Inquiry Received" })).toBeVisible();
});

test("a blocked cookie retains the click across SPA query navigation and the inquiry payload", async ({ page, context }) => {
  await page.addInitScript(() => {
    // Model browsers silently refusing document.cookie writes, without changing production settings.
    Object.defineProperty(Document.prototype, "cookie", { configurable: true, get: () => "", set: () => {} });
  });
  await page.goto("/contact-us");
  await expect.poll(() => page.evaluate(() => window.__rtMetaPixelInit)).toBe(true);
  // The head marker is synchronous; wait for the React navigation observers too.
  await expect.poll(() => pageViews(page)).toHaveLength(1);
  expect(await page.evaluate(() => window.__rtMetaFbc)).toBeUndefined();

  // Next.js observes history changes without a fresh document, including query-only changes.
  await page.evaluate(() => window.history.pushState(null, "", "?fbclid=Spa_Real-Click"));
  await expect.poll(() => page.evaluate(() => window.__rtMetaFbc)).toMatch(/^fb\.1\.\d{13}\.Spa_Real-Click$/);
  const firstFbc = await page.evaluate(() => window.__rtMetaFbc);
  await page.evaluate(() => window.history.pushState(null, "", "/contact-us"));
  expect((await context.cookies()).find(cookie => cookie.name === "_fbc")).toBeUndefined();

  const form = page.locator("form.rt-inquiry-form");
  await form.getByLabel("Your Name *").fill("Private Analytics Test");
  await form.getByLabel("Your Email *").fill("private@example.invalid");
  await form.getByLabel("Your WhatsApp *").fill("+1 555 0199");
  const requestPromise = page.waitForRequest(request => new URL(request.url()).pathname === "/api/send");
  await form.getByRole("button", { name: "SEND INQUIRY NOW" }).click();
  const request = await requestPromise;
  expect(request.postDataJSON().metaFbc).toBe(firstFbc);
  await expect(page.getByRole("heading", { name: "Inquiry Received" })).toBeVisible();
  expect(JSON.stringify(await analyticsCommands(page))).not.toContain("Spa_Real-Click");
});

test("only a successful inquiry records one Meta and TikTok Lead with the same ID", async ({ page }) => {
  const submissionIds: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/send" && request.method() === "POST") {
      submissionIds.push(request.postDataJSON().submissionId);
    }
  });
  await page.goto("/contact-us");
  const form = page.locator("form.rt-inquiry-form");
  await form.getByRole("button", { name: "SEND INQUIRY NOW" }).click();
  await expect(form).toBeVisible();
  expect(await metaLeads(page)).toHaveLength(0);

  await page.route("**/api/send", route => route.fulfill({ status: 503, json: { ok: false, message: "Please try again." } }));
  await form.getByLabel("Your Name *").fill("Private Analytics Test");
  await form.getByLabel("Your Email *").fill("private@example.invalid");
  // Missing country codes still submit; the server independently omits phone matching.
  await form.getByLabel("Your WhatsApp *").fill("08031234567");
  await form.getByLabel("Your Message").fill("Call me about a private order");
  await form.getByLabel("Product Interest").selectOption("Used Brand Bags");
  await form.getByRole("button", { name: "SEND INQUIRY NOW" }).click();
  await expect(form.getByRole("alert")).toContainText("Please try again.");
  expect(await metaLeads(page)).toHaveLength(0);
  expect((await analyticsCommands(page)).filter(command => command[1] === "generate_lead")).toHaveLength(0);

  await page.unroute("**/api/send");
  await page.route("**/api/send", route => route.abort("failed"));
  await form.getByRole("button", { name: "SEND INQUIRY NOW" }).click();
  await expect(form.getByRole("alert")).toContainText("Network error");
  expect(await metaLeads(page)).toHaveLength(0);
  expect(await tikTokCommands(page)).toEqual([["page"]]);

  await page.unroute("**/api/send");
  await page.route("**/api/send", route => route.fulfill({
    json: { ok: true, message: "Inquiry received.", event_id: route.request().postDataJSON().submissionId },
  }));
  await form.getByRole("button", { name: "SEND INQUIRY NOW" }).click();
  await expect(page.getByRole("heading", { name: "Inquiry Received" })).toBeVisible();
  const leads = await metaLeads(page);
  await expect(page.getByRole("heading", { name: "Inquiry Received" })).toBeFocused();
  const funnel = await analyticsCommands(page);
  expect(funnel.filter(command => command[1] === "inquiry_start")).toHaveLength(1);
  expect(funnel.filter(command => command[1] === "inquiry_error").map(command => command[2])).toEqual([
    expect.objectContaining({ error_type: "server_error" }),
    expect.objectContaining({ error_type: "network_error" }),
  ]);
  expect(funnel.filter(command => command[0] === "event" && command[1] === "generate_lead")).toEqual([
    ["event", "generate_lead", expect.objectContaining({ send_to: expect.stringMatching(/^G-/) })],
  ]);
  expect(leads).toHaveLength(1);
  expect(leads[0][2]).toEqual({ content_name: "wholesale_inquiry", content_category: "Used Brand Bags" });
  expect(submissionIds).toHaveLength(3);
  expect(new Set(submissionIds).size).toBe(1);
  expect(leads[0][3]).toEqual({ eventID: submissionIds[0] });
  expect(await tikTokCommands(page)).toEqual([["page"], ["track", "Lead", {}, { event_id: submissionIds[0] }]]);
  const serialized = JSON.stringify(await metaCommands(page));
  for (const privateValue of ["Private Analytics Test", "private@example.invalid", "08031234567", "Call me about a private order"]) {
    expect(serialized).not.toContain(privateValue);
  }
});

test("UTM attribution survives clean page URLs and SPA navigation", async ({ page }) => {
  await page.goto("/contact-us?utm_source=facebook&utm_medium=paid_social&utm_campaign=october-bags&email=buyer%40example.invalid&token=secret");
  await expect.poll(() => pageViews(page)).toHaveLength(1);
  const commands = await analyticsCommands(page);
  expect((await analyticsCommands(page)).filter(command => command[0] === "set").map(command => command[1])).toContainEqual(expect.objectContaining({ campaign_source: "facebook", campaign_medium: "paid_social", campaign_name: "october-bags" }));
  expect(commands.slice(0, commands.findIndex(command => command[0] === "config"))).toContainEqual([
    "set", expect.objectContaining({ page_location: new URL("/contact-us", page.url()).href, page_referrer: "" }),
  ]);
  await page.locator(".rt-logo-link").click();
  await expect.poll(() => pageViews(page)).toHaveLength(2);
  expect((await analyticsCommands(page)).filter(command => command[0] === "config")).toHaveLength(2);
  const serialized = JSON.stringify(await analyticsCommands(page));
  expect(serialized).not.toContain("example.invalid");
  expect(serialized).not.toContain("secret");
  await page.evaluate(() => window.history.pushState(null, "", "?utm_source=newsletter&utm_medium=email&utm_campaign=november"));
  await expect.poll(async () => JSON.stringify(await analyticsCommands(page))).toContain('"campaign_name":"november"');
  expect(await pageViews(page)).toHaveLength(2);
});

test("contact clicks record placement once and exclude share destinations", async ({ page }) => {
  await page.goto("/contact-us");
  await expect.poll(() => pageViews(page)).toHaveLength(1);
  // Prevent external navigation after our capture listener observes native activation.
  await page.evaluate(() => {
    document.addEventListener("click", event => event.preventDefault());
    document.addEventListener("auxclick", event => event.preventDefault());
  });
  await page.locator(".rt-floating-whatsapp").click();
  await page.locator('footer a[href="mailto:sales@realismthrift.com"]').first().focus();
  await page.keyboard.press("Enter");
  await page.locator('main a[href="tel:+8617279444062"]').first().click({ button: "middle" });
  let commands = await analyticsCommands(page);
  expect(commands.filter(command => command[1] === "whatsapp_click")).toEqual([
    ["event", "whatsapp_click", expect.objectContaining({ placement: "floating", page_path: "/contact-us" })],
  ]);
  expect(commands.filter(command => command[1] === "email_click")).toHaveLength(1);
  expect(commands.filter(command => command[1] === "phone_click")).toHaveLength(1);
  const contacts = async () => (await metaCommands(page)).filter(command => command[0] === "track" && command[1] === "Contact");
  expect(await contacts()).toEqual(Array.from({ length: 3 }, () => ["track", "Contact"]));
  await page.evaluate(() => {
    for (const href of ["https://wa.me/?text=private-message", "mailto:?subject=private-message", "mailto:privacy@realismthrift.com"]) {
      const link = document.createElement("a"); link.href = href; document.body.append(link); link.click(); link.remove();
    }
  });
  commands = await analyticsCommands(page);
  expect(commands.filter(command => command[1] === "whatsapp_click")).toHaveLength(1);
  expect(commands.filter(command => command[1] === "email_click")).toHaveLength(1);
  expect(commands.filter(command => command[1] === "generate_lead")).toHaveLength(0);
  expect(await contacts()).toHaveLength(3);
  expect(await metaLeads(page)).toHaveLength(0);
  expect(JSON.stringify(commands)).not.toContain("private-message");
});

test("sales WhatsApp draft matches the click record and respects opt-out", async ({ page }) => {
  const clicks: Record<string, unknown>[] = [];
  await page.route("**/api/whatsapp-click", async route => {
    if (route.request().method() === "POST") clicks.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  await page.addInitScript(() => localStorage.setItem("rt-google-measurement", "granted"));
  await page.goto("/contact-us?gclid=demo123&utm_term=wholesale+clothes");
  await expect.poll(() => pageViews(page)).toHaveLength(1);
  const link = page.locator(".rt-floating-whatsapp");
  const original = await link.getAttribute("href");
  await page.evaluate(() => {
    document.addEventListener("click", event => {
      event.preventDefault();
      const anchor = event.target instanceof Element && event.target.closest("a");
      if (anchor) document.body.dataset.observedHref = anchor.href;
    });
  });
  await link.click();
  await expect.poll(() => clicks.length).toBe(1);
  const draft = await page.locator("body").getAttribute("data-observed-href");
  expect(clicks[0]).toMatchObject({
    reference: expect.stringMatching(/^GAD-[2-9A-HJ-NP-Z]{12}$/),
    placement: "floating", landing_path: "/contact-us", page_path: "/contact-us",
    gclid: "demo123", utm_term: "wholesale clothes",
  });
  expect(new URL(draft!).searchParams.get("text")).toContain("Ref: " + clicks[0].reference);
  expect(draft).not.toContain("demo123");
  await expect(link).toHaveAttribute("href", original!);
  await page.evaluate(() => localStorage.setItem("rt-google-measurement", "denied"));
  await link.press("Enter");
  expect(await page.locator("body").getAttribute("data-observed-href")).toBe(original);
  expect(clicks).toHaveLength(1);
  expect(await metaLeads(page)).toHaveLength(0);
});
