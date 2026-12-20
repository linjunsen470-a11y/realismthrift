"use client";

import { FormEvent, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  LoaderCircle,
  MessageCircle,
  TriangleAlert,
} from "lucide-react";
import { trackEvent, trackGoogleAdsLead, trackMetaLead, trackTikTokLead } from "./Analytics";
import { captureInquiryAdClickIds } from "@/lib/ad-click-ids";
import { localePath, type Locale } from "@/lib/i18n/routing";
import { createTranslator, type Messages } from "@/lib/i18n/translate";
import {
  bags, businesses, clothes, containerLabels, containers, markets, mixed, ranges, validPhone,
} from "@/lib/inquiries/intake";

interface InquiryFormProps {
  locale?: Locale;
  messages?: Messages;
  variant?: "default" | "sidebar";
  showWhatsApp?: boolean;
}

type SubmissionState =
  | { status: "idle" | "loading" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

export function InquiryForm({
  locale = "en",
  messages,
  variant = "default",
  showWhatsApp = false,
}: InquiryFormProps) {
  const t = createTranslator(messages);
  const [product, setProduct] = useState("");
  const unit = product === clothes ? t("bales") : product === bags ? t("boxes") : t("pairs");
  const [submission, setSubmission] = useState<SubmissionState>({
    status: "idle",
  });
  const submissionAttemptRef = useRef<{
    id: string;
    fingerprint: string;
  } | null>(null);
  const isSubmittingRef = useRef(false);
  const formId = useId();
  const isSidebar = variant === "sidebar";
  const startedRef = useRef(false);
  const successHeadingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (submission.status === "success") successHeadingRef.current?.focus();
  }, [submission.status]);

  function trackFormEvent(name: string, extra: Record<string, string> = {}) {
    trackEvent(name, {
      form_name: "wholesale_inquiry",
      form_variant: variant,
      page_path: window.location.pathname,
      ...extra,
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setSubmission({ status: "loading" });

    const form = event.currentTarget;
    try {
      const formData = new FormData(form);
      const formValues = Object.fromEntries(formData.entries()) as Record<
        string,
        string
      >;
      if (!validPhone(formValues.whatsapp.trim())) {
        setSubmission({ status: "error", message: t("Check your WhatsApp number (7–15 digits).") });
        form.querySelector<HTMLInputElement>('input[name="whatsapp"]')?.focus();
        return;
      }
      const fingerprint = JSON.stringify(formValues);

      if (submissionAttemptRef.current?.fingerprint !== fingerprint) {
        submissionAttemptRef.current = {
          id: crypto.randomUUID(),
          fingerprint,
        };
      }

      const payload = {
        ...formValues,
        submissionId: submissionAttemptRef.current.id,
        sourcePath: window.location.pathname,
        ...captureInquiryAdClickIds(),
      };

      const response = await fetch("/api/send", {
        signal: AbortSignal.timeout(30_000),
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        event_id?: string;
      } | null;

      if (response.ok && result?.ok) {
        form.reset();
        submissionAttemptRef.current = null;
        setSubmission({
          status: "success",
          message:
            locale === "en"
              ? (result.message ??
                t(
                  "Inquiry received. Our sales team aims to reply within 12 hours.",
                ))
              : t(
                  "Inquiry received. Our sales team aims to reply within 12 hours.",
                ),
        });

        const eventId =
          typeof result.event_id === "string" ? result.event_id : undefined;

        // Track only non-identifying lead metadata. Never send contact details or free text.
        try {
          trackEvent("generate_lead", {
            form_name: "wholesale_inquiry",
            product_interest: formValues.product || "not_specified",
            quantity: formValues.quantity || "not_specified",
            page_path: window.location.pathname,
          });
        } catch {
          // Analytics must not turn an accepted inquiry into a displayed error.
        }
        try {
          trackMetaLead(formValues.product, eventId);
        } catch {
          // A pixel failure must not turn an accepted inquiry into a displayed error.
        }
        trackTikTokLead(eventId);
        try {
          void trackGoogleAdsLead({
            eventId,
            email: formValues.email,
            whatsapp: formValues.whatsapp,
          });
        } catch {
          // A Google Ads conversion error must not turn an accepted inquiry into a displayed error.
        }

        return;
      }

      trackFormEvent("inquiry_error", {
        error_type:
          response.status === 429
            ? "rate_limited"
            : response.status >= 500
              ? "server_error"
              : "request_rejected",
      });
      setSubmission({
        status: "error",
        message:
          (locale === "en" ? result?.message : undefined) ??
          (response.status === 429
            ? t(
                "Too many inquiries were submitted from this connection. Please wait a few minutes and try again.",
              )
            : result?.message && Object.hasOwn(messages ?? {}, result.message)
              ? t(result.message)
              : t(
                  "We could not send your inquiry right now. Please try again or contact us via WhatsApp.",
                )),
      });
    } catch {
      trackFormEvent("inquiry_error", { error_type: "network_error" });
      setSubmission({
        status: "error",
        message: t(
          "Network error. Please try again or contact us via WhatsApp.",
        ),
      });
    } finally {
      isSubmittingRef.current = false;
    }
  }

  if (submission.status === "success") {
    return (
      <div
        className={`rt-form-state rt-form-state-success${isSidebar ? " is-sidebar" : ""}`}
        role="status"
        aria-live="polite"
      >
        <CheckCircle2 size={24} strokeWidth={2.2} />
        <h3 ref={successHeadingRef} tabIndex={-1}>
          {t("Inquiry Received")}
        </h3>
        <p>{submission.message}</p>
      </div>
    );
  }

  return (
    <form
      className={`rt-inquiry-form${isSidebar ? " is-sidebar" : ""}`}
      onSubmit={handleSubmit}
      onChange={() => {
        if (startedRef.current) return;
        startedRef.current = true;
        trackFormEvent("inquiry_start");
      }}
      aria-busy={submission.status === "loading" ? "true" : "false"}
    >
      <div className="rt-form-group">
        <label htmlFor={`${formId}-product`}>{t("Product Interest")} *</label>
        <select id={`${formId}-product`} name="product" required value={product} onChange={(e) => setProduct(e.target.value)}>
          <option value="">{t("Select product...")}</option>
          <option value="Used Brand Clothes">{t("Used Brand Clothes")}</option>
          <option value="Used Brand Shoes">{t("Used Brand Shoes")}</option>
          <option value="Used Brand Bags">{t("Used Brand Bags")}</option>
          <option value="Mixed Products">{t("Mixed Products")}</option>
        </select>
      </div>

      <div className="rt-form-group">
        <label htmlFor={`${formId}-business`}>{t("Business type")} *</label>
        <select id={`${formId}-business`} name="business" required>
          <option value="">{t("Choose one")}</option>
          {businesses.map((item) => <option key={item} value={item}>{t(item)}</option>)}
        </select>
      </div>

      {product === bags && (
        <div className="rt-form-group">
          <label htmlFor={`${formId}-market`}>{t("Sales market")} *</label>
          <select id={`${formId}-market`} name="market" required>
            <option value="">{t("Choose one")}</option>
            {markets.map((item) => <option key={item} value={item}>{t(item)}</option>)}
          </select>
          <p className="rt-form-note">{t("Small box orders are welcome for review. Packing and minimums vary by category.")}</p>
        </div>
      )}

      <div className="rt-form-group">
        <label htmlFor={`${formId}-quantity`}>{t("Your Quantity")} *</label>
        <select key={product} id={`${formId}-quantity`} name="quantity" required disabled={!product}>
          <option value="">{product ? t("Select quantity...") : t("Select product...")}</option>
          {ranges(product).map((range) => (
            <option key={range} value={range}>{range} {unit}</option>
          ))}
          {product === mixed && <option value="Custom mix">{t("Custom mix")}</option>}
          {containers.map((item, i) => <option key={item} value={item}>{t(containerLabels[i])}</option>)}
        </select>
        {product === clothes && (
          <p className="rt-form-note">
            {t("Standard orders start at 20 bales (about 1,000 pieces). Counts and minimums vary by category. Smaller inquiries are welcome.")}
          </p>
        )}
      </div>

      <div className="rt-form-grid">
        <input
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="new-password"
          className="hidden"
          aria-hidden="true"
          data-lpignore="true"
        />

        <div className="rt-form-group">
          <label htmlFor={`${formId}-name`}>{t("Your Name *")}</label>
          <input
            id={`${formId}-name`}
            name="name"
            type="text"
            autoComplete="name"
            maxLength={80}
            required
            placeholder={t("John Smith")}
          />
        </div>

        <div className="rt-form-group">
          <label htmlFor={`${formId}-email`}>{t("Your Email *")}</label>
          <input
            id={`${formId}-email`}
            name="email"
            type="email"
            autoComplete="email"
            maxLength={120}
            spellCheck={false}
            inputMode="email"
            required
            placeholder="john@company.com"
          />
        </div>

        <div className="rt-form-group">
          <label htmlFor={`${formId}-whatsapp`}>{t("Your WhatsApp *")}</label>
          <input
            id={`${formId}-whatsapp`}
            name="whatsapp"
            type="tel"
            autoComplete="tel"
            maxLength={32}
            inputMode="tel"
            aria-describedby={`${formId}-whatsapp-hint`}
            required
            placeholder="+1 234 567 8900"
          />
          <p id={`${formId}-whatsapp-hint`} className="rt-form-note">
            {t("Please include your country code, starting with + or 00.")}
          </p>
        </div>

        <div className="rt-form-group">
          <label htmlFor={`${formId}-country`}>{t("Your Country")} *</label>
          <input
            id={`${formId}-country`}
            name="country"
            type="text"
            autoComplete="country-name"
            required
            maxLength={80}
            placeholder={t("Nigeria, Philippines...")}
          />
        </div>
      </div>

      <div className="rt-form-grid">
        <div className="rt-form-group">
          <label htmlFor={`${formId}-company`}>{t("Company (optional)")}</label>
          <input id={`${formId}-company`} type="text" name="company" maxLength={80} autoComplete="organization" />
        </div>
        <div className="rt-form-group">
          <label htmlFor={`${formId}-profile`}>{t("Website or store page (optional)")}</label>
          <input id={`${formId}-profile`} type="text" name="profile" maxLength={140} />
        </div>
      </div>

      <div className="rt-form-group">
        <label htmlFor={`${formId}-message`}>{t("Your Message")}</label>
        <textarea
          id={`${formId}-message`}
          name="message"
          rows={isSidebar ? 4 : 5}
          spellCheck={true}
          maxLength={1600}
          placeholder={t(
            "Tell us about your requirements, target market, quantity needed...",
          )}
        />
      </div>

      <div className={`rt-form-actions${isSidebar ? " is-sidebar" : ""}`}>
        <button
          type="submit"
          className="rt-form-submit"
          disabled={submission.status === "loading"}
        >
          {submission.status === "loading"
            ? t("SENDING…")
            : t("SEND INQUIRY NOW")}
          {submission.status === "loading" ? (
            <LoaderCircle
              size={16}
              className="animate-spin"
              aria-hidden="true"
            />
          ) : null}
          {submission.status !== "loading" && (
            <ArrowRight size={16} strokeWidth={2.25} />
          )}
        </button>

        {showWhatsApp && !isSidebar ? (
          <a
            href={`https://wa.me/8617279444062?text=${encodeURIComponent(t("Hi, I want to get a wholesale price list"))}`}
            target="_blank"
            rel="noopener noreferrer"
            className="rt-form-whatsapp"
          >
            <MessageCircle size={18} strokeWidth={2.2} />
            {t("WhatsApp")}
          </a>
        ) : null}
      </div>

      {!isSidebar ? (
        <p className="rt-form-note">
          {t("We aim to reply within 12 hours. Free consultation.")}
        </p>
      ) : null}

      <p className="rt-form-note">
        {t(
          "We use your details to respond to your inquiry. After a successful inquiry, we share your email and, when valid, your international WhatsApp number in hashed form with Meta for advertising measurement. ",
        )}
        <Link
          href={localePath("/privacy-policy", locale)}
          className="underline"
        >
          {t("Privacy Policy")}
        </Link>
      </p>

      {submission.status === "error" ? (
        <div
          className="rt-form-state rt-form-state-error"
          role="alert"
          aria-live="polite"
        >
          <TriangleAlert size={18} strokeWidth={2.2} />
          <p>{submission.message}</p>
          <a
            href="https://wa.me/8617279444062"
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            {t("Contact us on WhatsApp")}
          </a>
        </div>
      ) : null}
    </form>
  );
}
