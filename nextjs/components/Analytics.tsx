"use client";

import { attachReference, observeLanding } from "@/lib/whatsapp-client";
import Script from "next/script";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { captureMetaFbc, isMetaEventId, isMetaMeasurementEnabled, metaLeadEventOptions, metaLeadParams, metaPixelBaseCode, metaPixelNoscriptSrc, resolveFacebookPixelId } from "@/lib/meta-pixel";
import { isUtilityPath } from "./SiteChrome";
import { resolveTikTokPixelId, tikTokPixelBaseCode } from "@/lib/tiktok-pixel";
import { captureGoogleClickIds, clearGoogleClickIds } from "@/lib/ad-click-ids";
import { recordGoogleAdsLeadConversion, resolveGoogleAdsConversionLabel, resolveGoogleAdsId } from "@/lib/google-ads";
import { campaignParameters, googlePageLocation } from "@/lib/analytics-campaign";
import { measurementConsent, optInRegions, savedMeasurementChoice, saveMeasurementChoice, type MeasurementChoice } from "@/lib/google-consent";
import { splitLocale } from "@/lib/i18n/routing";

const isAnalyticsEnabled = isMetaMeasurementEnabled(process.env.NEXT_PUBLIC_ANALYTICS_ENABLED, process.env.NEXT_PUBLIC_META_ENVIRONMENT);
const GA_ID = process.env.NEXT_PUBLIC_GA_ID?.trim() || "G-854G1RXBJM";
const GOOGLE_ADS_ID = resolveGoogleAdsId(process.env.NEXT_PUBLIC_GOOGLE_ADS_ID);
const GOOGLE_ADS_LEAD_LABEL = resolveGoogleAdsConversionLabel(process.env.NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL);
const FB_PIXEL_ID = resolveFacebookPixelId(process.env.NEXT_PUBLIC_FB_PIXEL_ID);
const TIKTOK_PIXEL_ID = resolveTikTokPixelId(process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ID);
const productPageNames: Readonly<Record<string, string | undefined>> = {
  "/used-brand-clothes": "Used Brand Clothes",
  "/used-brand-shoes": "Used Brand Shoes",
  "/used-brand-bag": "Used Brand Bags",
};

function metaPixelActive(pathname: string) {
  return isAnalyticsEnabled && Boolean(FB_PIXEL_ID) && !isUtilityPath(pathname);
}

/**
 * Official Meta base code in the document head.
 * Rendered during SSR for each URL, so Events Manager can see fbq without waiting for hydration.
 * next/script beforeInteractive only queues the snippet inside __next_s, which the installer misses.
 */
export function MetaPixelHead() {
  const pathname = usePathname();
  if (!metaPixelActive(pathname) || !FB_PIXEL_ID) return null;
  const code = metaPixelBaseCode(FB_PIXEL_ID);
  if (!code) return null;

  return (
    <>
      <script id="meta-pixel" dangerouslySetInnerHTML={{ __html: code }} />
      <noscript>
        {/* 1x1 Meta fallback for browsers with JavaScript disabled. next/image cannot sit inside noscript. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          alt=""
          height={1}
          width={1}
          style={{ display: "none" }}
          src={metaPixelNoscriptSrc(FB_PIXEL_ID)}
        />
      </noscript>
    </>
  );
}

export function TikTokPixelHead() {
  const pathname = usePathname();
  if (!isAnalyticsEnabled || !TIKTOK_PIXEL_ID || isUtilityPath(pathname)) return null;
  return <script id="tiktok-pixel" dangerouslySetInnerHTML={{ __html: tikTokPixelBaseCode(TIKTOK_PIXEL_ID) }} />;
}

declare global {
  interface Window {
    ttq?: { track: (event: "Lead", properties: Record<string, never>, options: { event_id: string }) => void };
  }
}

export function trackTikTokLead(eventId?: string) {
  if (typeof window === "undefined" || !isAnalyticsEnabled || !TIKTOK_PIXEL_ID || isUtilityPath(window.location.pathname)) return;
  if (!eventId || !isMetaEventId(eventId)) return;
  try {
    window.ttq?.track("Lead", {}, { event_id: eventId.trim() });
  } catch {
    // A blocked or broken SDK cannot change the result of a saved inquiry.
  }
}

type ConsentCopy = { title: string; description: string; allow: string; decline: string };

export default function Analytics({ consentCopy }: { consentCopy: ConsentCopy }) {
  const pathname = usePathname();
  if (isUtilityPath(pathname) || !isAnalyticsEnabled) return null;

  return (
    <>
      <Suspense fallback={null}>
        <GoogleTag pathname={pathname} consentCopy={consentCopy} />
        <ContactClickEvents />
      </Suspense>
      {FB_PIXEL_ID ? (
        <Suspense fallback={null}><MetaPixelNavigation pathname={pathname} /></Suspense>
      ) : null}
    </>
  );
}

function GoogleTag({ pathname, consentCopy }: { pathname: string; consentCopy: ConsentCopy }) {
  const searchParams = useSearchParams();
  const [initialized, setInitialized] = useState(false);
  const [choice, setChoice] = useState<MeasurementChoice | null>(null);
  const lastPagePath = useRef<string | null>(null);

  useEffect(() => {
    captureGoogleClickIds();
    observeLanding();
  }, [pathname, searchParams]);

  useEffect(() => {
    if (!initialized || !window.gtag) return;
    const campaign = campaignParameters(searchParams.toString());
    if (Object.keys(campaign).length) window.gtag("set", campaign);
    const pageLocation = googlePageLocation(window.location.href);
    window.gtag("set", { page_location: pageLocation });
    if (lastPagePath.current === pathname) return;
    lastPagePath.current = pathname;
    window.gtag("event", "page_view", {
      send_to: GA_ID,
      page_title: document.title,
      page_location: pageLocation,
      page_path: pathname,
    });
  }, [pathname, searchParams, initialized]);

  return (
    <>
      <Script id="google-analytics" strategy="afterInteractive" onReady={() => {
        setChoice(savedMeasurementChoice());
        setInitialized(true);
      }}>
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('consent', 'default', ${JSON.stringify({ ...measurementConsent("denied"), region: optInRegions })});
          gtag('consent', 'default', ${JSON.stringify(measurementConsent("granted"))});
          var savedChoice = (${savedMeasurementChoice.toString()})();
          if (savedChoice) gtag('consent', 'update', (${measurementConsent.toString()})(savedChoice));
          gtag('js', new Date());
          gtag('set', 'url_passthrough', true);
          gtag('set', 'ads_data_redaction', true);
          gtag('set', {
            page_location: (${googlePageLocation.toString()})(window.location.href),
            page_referrer: document.referrer ? document.referrer.split(/[?#]/)[0] : ''
          });
          gtag('set', (${campaignParameters.toString()})(window.location.search));
          gtag('config', ${JSON.stringify(GA_ID)}, {
            send_page_view: false,
            allow_google_signals: false,
            allow_ad_personalization_signals: false
          });
          ${GOOGLE_ADS_ID ? `gtag('config', ${JSON.stringify(GOOGLE_ADS_ID)}${GOOGLE_ADS_LEAD_LABEL ? ", { allow_enhanced_conversions: true }" : ""});` : ""}
        `}
      </Script>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
        strategy="afterInteractive"
      />
      {initialized && (!choice || splitLocale(pathname).path === "/privacy-policy") && (
        <section id="google-measurement" aria-labelledby="google-measurement-title" className="bg-[#f4f3ec] px-5 py-3 text-sm">
          <div className="rt-container flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold" id="google-measurement-title">{consentCopy.title}</h2>
              <p>{consentCopy.description}</p>
            </div>
            <div className="flex max-w-full flex-wrap gap-2">
              {(["granted", "denied"] as const).map(value => (
                <button key={value} type="button" aria-pressed={choice === value}
                  className="rounded border border-current px-4 py-2 font-semibold aria-pressed:bg-black aria-pressed:text-white"
                  onClick={() => {
                    saveMeasurementChoice(value);
                    observeLanding();
                    window.gtag?.("consent", "update", measurementConsent(value));
                    setChoice(value);
                    if (value === "denied") clearGoogleClickIds();
                    else captureGoogleClickIds({ consentChoice: "granted" });
                  }}>
                  {value === "granted" ? consentCopy.allow : consentCopy.decline}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}
    </>
  );
}

function MetaPixelNavigation({ pathname }: { pathname: string }) {
  const searchParams = useSearchParams();
  const trackedPath = useRef<string | null>(null);

  useEffect(() => {
    captureMetaFbc();
  }, [pathname, searchParams]);

  useEffect(() => {
    if (trackedPath.current === pathname) return;
    // The head snippet already queued PageView for the document that was loaded.
    const skipInitial = trackedPath.current === null && pathname === window.__rtMetaPixelDocumentPath;
    trackedPath.current = pathname;
    if (!skipInitial) trackMetaEvent("PageView");
    const productName = productPageNames[splitLocale(pathname).path];
    if (productName) trackMetaEvent("ViewContent", { content_name: productName });
  }, [pathname]);

  return null;
}

/**
 * Send a deliberately limited, non-identifying event to GA4.
 * Never pass names, email addresses, phone numbers, company names, or free text.
 */
export function trackEvent(eventName: string, params?: Record<string, string>) {
  if (typeof window === "undefined" || !isAnalyticsEnabled || !window.gtag) return;
  if (isUtilityPath(window.location.pathname)) return;
  try {
    window.gtag("event", eventName, { ...params, send_to: GA_ID });
  } catch {
    // Measurement must never prevent navigation or form interaction.
  }
}

/**
 * Native Google Ads Lead conversion with optional pre-hashed Enhanced Conversions user_data.
 * Remains inactive unless NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL is configured.
 */
export async function trackGoogleAdsLead(input: {
  eventId?: string;
  email?: string;
  whatsapp?: string;
}) {
  if (typeof window === "undefined" || !isAnalyticsEnabled || !window.gtag) return;
  if (isUtilityPath(window.location.pathname)) return;
  if (!GOOGLE_ADS_ID || !GOOGLE_ADS_LEAD_LABEL) return;
  try {
    await recordGoogleAdsLeadConversion({
      gtag: window.gtag,
      adsId: GOOGLE_ADS_ID,
      conversionLabel: GOOGLE_ADS_LEAD_LABEL,
      eventId: input.eventId,
      email: input.email,
      whatsapp: input.whatsapp,
      allowUserData: savedMeasurementChoice() !== "denied",
    });
  } catch {
    // Measurement must never prevent navigation or form interaction.
  }
}

/** Delegate native link activation so server-rendered contact links stay lightweight.
 * Match business destinations only, excluding article-share links and privacy contacts.
 */
function ContactClickEvents() {
  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.type === "auxclick" && event.button !== 1) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!link) return;
      const href = link.getAttribute("href");
      if (!href) return;
      let url: URL;
      try {
        url = new URL(href, document.baseURI);
      } catch {
        return;
      }
      const eventName = url.origin === "https://wa.me" && url.pathname === "/8617279444062"
        ? "whatsapp_click"
        : url.protocol === "mailto:" && url.pathname === "sales@realismthrift.com"
          ? "email_click"
          : url.protocol === "tel:" && url.pathname === "+8617279444062" ? "phone_click" : null;
      if (!eventName) return;
      const placement = link.closest(".rt-floating-actions") ? "floating"
        : link.closest(".rt-form-state-error") ? "inquiry_error"
        : link.closest(".rt-inquiry-form") ? "inquiry_form"
        : link.closest("footer") ? "footer"
        : link.closest("header") ? "header" : "page_content";
      if (eventName === "whatsapp_click") attachReference(link, placement);
      trackEvent(eventName, { placement, page_path: window.location.pathname });
      trackMetaEvent("Contact");
    }
    document.addEventListener("click", onClick, true);
    document.addEventListener("auxclick", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("auxclick", onClick, true);
    };
  }, []);
  return null;
}

/**
 * Meta standard Lead for one successful inquiry.
 * Automatic configuration stays off so the pixel cannot read form fields.
 * Never pass names, email addresses, phone numbers, WhatsApp numbers, or free text.
 * eventId matches the Conversions API event_id. The browser API name is eventID.
 */
export function trackMetaLead(productInterest?: string, eventId?: string) {
  const params = metaLeadParams(productInterest);
  const options = metaLeadEventOptions(eventId);
  if (options) {
    trackMetaEvent("Lead", params, options);
    return;
  }
  trackMetaEvent("Lead", params);
}

function trackMetaEvent(
  eventName: "PageView" | "ViewContent" | "Contact" | "Lead",
  ...data: [params?: Record<string, string>, options?: { eventID: string }]
) {
  if (typeof window === "undefined" || !metaPixelActive(window.location.pathname) || typeof window.fbq !== "function") return;
  try {
    window.fbq("track", eventName, ...data);
  } catch {
    // Measurement must never prevent navigation or form interaction.
  }
}
