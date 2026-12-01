import { createPageMetadata } from "@/lib/metadata";
import "@/app/internal-pages.css";
import Link from "next/link";
import { Scale, CheckCircle, HelpCircle } from "lucide-react";
import { getTranslator, localizeMetadata } from "@/lib/i18n/server";
import { localePath, type Locale } from "@/lib/i18n/routing";

export function getPageMetadata(locale: Locale = "en") {
  const t = getTranslator(locale);
  return localizeMetadata(
    createPageMetadata({
      title: t("Terms of Service | Wholesale Order Rules"),
      description: t(
        "Read the official terms and conditions for wholesale orders, payment schedules, shipping responsibilities, and quality claims at RealismThrift.",
      ),
      openGraph: {
        title: t("RealismThrift Terms of Service"),
        description: t(
          "Legal terms governing our wholesale business relationship and export operations.",
        ),
      },
      alternates: {
        canonical: "/terms-of-service",
      },
    }),
    locale,
  );
}

export default function TermsOfServicePage({
  locale = "en",
}: { locale?: Locale } = {}) {
  const t = getTranslator(locale);

  return (
    <div className="bg-[#fcfcf9]">
      {/* PAGE HERO */}
      <section className="rt-legal-hero relative overflow-hidden bg-[#1a1a1a]">
        <div className="rt-container relative z-10">
          <div className="max-w-[800px]">
            <nav className="rt-breadcrumb mb-5 justify-start">
              <Link href={localePath("/", locale)}>{t("Home")}</Link>
              <span>›</span>
              <span className="text-white/70">{t("Terms of Service")}</span>
            </nav>
            <div className="rt-legal-tag">{t("TERMS")}</div>
            <h1 className="rt-page-hero-title text-white mb-4">
              {locale === "en" ? (
                <>
                  {t("Terms of ")}
                  <span className="text-brand-gold">{t("Service")}</span>
                </>
              ) : (
                t("Terms of Service")
              )}
            </h1>
            <p className="text-white/60 text-lg leading-relaxed">
              {t(
                "Last updated: December 1, 2026. These terms govern your business relationship with Dongguan Huihe Realismthrift Trading Co., Ltd.",
              )}
            </p>
          </div>
        </div>
      </section>

      {/* CONTENT */}
      <section className="pb-24">
        <div className="rt-container">
          <div className="rt-legal-grid">
            {/* MAIN CONTENT */}
            <div className="rt-legal-content-shell">
              <div className="rt-prose max-w-none">
                <h2>{t("1. Acceptance of Terms")}</h2>
                <p>
                  {t(
                    "By accessing and using this website, you accept and agree to be bound by the terms and provision of this agreement. In addition, when using this website's particular services, you shall be subject to any posted guidelines or rules applicable to such services.",
                  )}
                </p>

                <h2>{t("2. Wholesale Account & Inquiries")}</h2>
                <p>
                  {t(
                    "Our services are primarily intended for wholesale business entities. By submitting an inquiry, you represent that you are a business representative. You are responsible for maintaining the confidentiality of any account information and for all activities that occur under your business name.",
                  )}
                </p>

                <h2>{t("3. Ordering & Payment")}</h2>
                <p>
                  {t(
                    "All orders are subject to acceptance by Dongguan Huihe Realismthrift Trading Co., Ltd.",
                  )}
                </p>
                <ul>
                  <li>
                    <strong>{t("Price Quotations:")}</strong>
                    {t(" Valid for 15 days unless otherwise specified.")}
                  </li>
                  <li>
                    <strong>{t("Advance payment:")}</strong>
                    {t(
                      " We require 30% of the total order price in advance to start sorting and packing. This payment counts toward the price. If an order is cancelled, any refund depends on the agreed order terms, work already completed and applicable law.",
                    )}
                  </li>
                  <li>
                    <strong>{t("Balance:")}</strong>
                    {t(
                      " The remaining 70% of the total order price is due in full before loading and shipment.",
                    )}
                  </li>
                  <li>
                    <strong>{t("Currency:")}</strong>
                    {t(
                      " All transactions are processed in USD unless agreed otherwise.",
                    )}
                  </li>
                </ul>

                <h2>{t("4. Shipping & Export")}</h2>
                <p>{t("We handle the export process from China. However:")}</p>
                <ul>
                  <li>
                    {t("Delivery timelines are estimates and not guarantees.")}
                  </li>
                  <li>
                    {t(
                      "RealismThrift is not responsible for delays caused by shipping lines or customs inspections at destination.",
                    )}
                  </li>
                  <li>
                    {t(
                      "Import duties, taxes, and local clearance fees are the sole responsibility of the buyer.",
                    )}
                  </li>
                </ul>

                <h2>{t("5. Quality Standards & Claims")}</h2>
                <p>
                  {t(
                    "We maintain A-Grade quality standards. If you receive goods that significantly deviate from the agreed specifications:",
                  )}
                </p>
                <ul>
                  <li>
                    {t(
                      "Claims must be submitted within 30 days of receiving the container.",
                    )}
                  </li>
                  <li>
                    {t(
                      "High-quality photo and video evidence of the issues must be provided.",
                    )}
                  </li>
                  <li>
                    {t(
                      "Approved claims will be compensated via credit on the subsequent order or replacement goods.",
                    )}
                  </li>
                </ul>

                <h2>{t("6. Intellectual Property")}</h2>
                <p>
                  {t(
                    "The website and its original content, features, and functionality are owned by Dongguan Huihe Realismthrift Trading Co., Ltd. and are protected by international copyright, trademark, and other intellectual property laws.",
                  )}
                </p>

                <h2>{t("7. Limitation of Liability")}</h2>
                <p>
                  {t(
                    "Dongguan Huihe Realismthrift Trading Co., Ltd. shall not be liable for any indirect, incidental, special, consequential or punitive damages resulting from your use of the service or products purchased.",
                  )}
                </p>

                <h2>{t("8. Governing Law")}</h2>
                <p>
                  {t(
                    "These terms shall be governed and construed in accordance with the laws of the People's Republic of China, without regard to its conflict of law provisions.",
                  )}
                </p>
              </div>
            </div>

            {/* SIDEBAR */}
            <aside className="space-y-6">
              <div className="rt-legal-sidebar-card p-8">
                <Scale className="text-brand-red mb-4" size={32} />
                <h3 className="text-lg font-bold mb-3 font-montserrat text-brand-dark">
                  {t("Business Compliance")}
                </h3>
                <p className="text-gray-500 text-sm leading-relaxed mb-6">
                  {t(
                    "Our terms are designed to ensure a transparent and fair trading environment for global wholesalers.",
                  )}
                </p>
                <div className="space-y-3">
                  <div className="flex items-center gap-3 text-xs font-bold text-gray-700 uppercase tracking-wider">
                    <CheckCircle size={14} className="text-brand-red" />
                    <span>{t("Transparent Pricing")}</span>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-bold text-gray-700 uppercase tracking-wider">
                    <CheckCircle size={14} className="text-brand-red" />
                    <span>{t("Clear Quality Grades")}</span>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-bold text-gray-700 uppercase tracking-wider">
                    <CheckCircle size={14} className="text-brand-red" />
                    <span>{t("Secure Transactions")}</span>
                  </div>
                </div>
              </div>

              <div className="rt-legal-sidebar-card p-8 bg-brand-light">
                <HelpCircle className="text-brand-gold mb-4" size={32} />
                <h4 className="font-bold mb-3 font-montserrat">
                  {t("Have a Question?")}
                </h4>
                <p className="text-sm text-gray-500 mb-6 leading-relaxed">
                  {t(
                    "If you have any doubts about our wholesale terms, our sales team is here to help.",
                  )}
                </p>
                <Link
                  href={localePath("/contact-us", locale)}
                  className="inline-block w-full text-center py-3 bg-brand-gold text-brand-dark rounded-sm font-bold text-[0.8rem] hover:transform hover:-translate-y-1 transition-all"
                >
                  {t("Contact Sales")}
                </Link>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </div>
  );
}
