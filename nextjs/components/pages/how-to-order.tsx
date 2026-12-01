import { createPageMetadata } from "@/lib/metadata";
import "@/app/internal-pages.css";
import Image from "next/image";
import Link from "next/link";
import { InquiryForm } from "@/components/InquiryForm";
import {
  Landmark,
  Wallet,
  CreditCard,
  Ship,
  Package,
  Plane,
} from "lucide-react";
import {
  getClientMessages,
  getTranslator,
  localizeMetadata,
} from "@/lib/i18n/server";
import { localePath, type Locale } from "@/lib/i18n/routing";

export function getPageMetadata(locale: Locale = "en") {
  const t = getTranslator(locale);
  return localizeMetadata(
    createPageMetadata({
      title: t("How to Order Wholesale Used Clothes & Shoes"),
      description: t(
        "Learn our 7-step B2B wholesale process. From inquiry and price negotiation to quality inspection and global container shipment. Simple and transparent.",
      ),
      openGraph: {
        title: t(
          "How to Order Wholesale from RealismThrift | Step-by-Step Guide",
        ),
        description: t(
          "Our simple 7-step process for wholesale used brand clothes, shoes and bags. High quality, competitive pricing, and reliable shipping.",
        ),
        images: ["/img/order/order-hero.webp"],
      },
      alternates: {
        canonical: "/how-to-order",
      },
    }),
    locale,
  );
}

export default function HowToOrderPage({
  locale = "en",
}: { locale?: Locale } = {}) {
  const t = getTranslator(locale);
  const volumeFormat = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });

  return (
    <div className="bg-white">
      <section className="rt-page-hero">
        <div className="absolute inset-0 z-0">
          <Image
            src="/img/order/order-hero.webp"
            alt={t(
              "RealismThrift Ordering Guide - 7-Step Process to Wholesale Second Hand Branded Fashion from China Factory",
            )}
            fill
            sizes="100vw"
            className="object-cover"
            priority
          />
        </div>
        <div className="rt-page-hero-overlay" />
        <div className="rt-container relative z-10 text-center md:text-left">
          <div className="rt-fade-in">
            <nav className="rt-breadcrumb mb-5 justify-center md:justify-start">
              <Link href={localePath("/", locale)}>{t("Home")}</Link>
              <span>›</span>
              <span className="text-white/70">{t("How To Order")}</span>
            </nav>
            <div className="inline-block bg-brand-red text-white font-montserrat font-bold text-[0.65rem] tracking-[0.12em] px-[0.875rem] py-[0.3rem] rounded-[2px] mb-[1rem] uppercase">
              {t("7-Step Process · Order Guide")}
            </div>
            <h1 className="rt-page-hero-title mb-5 text-[clamp(2rem,6vw,3.5rem)] leading-[1.1]">
              {locale === "en" ? (
                <>
                  {t("How To ")}
                  <span className="text-brand-gold">{t("Order")}</span>
                </>
              ) : (
                t("How To Order")
              )}
            </h1>
            <p className="rt-page-hero-sub max-w-[620px] mb-9 leading-[1.8] text-[1.05rem]">
              {t(
                "Simple 7-step process to wholesale used brand clothes, shoes and bags from RealismThrift. From inquiry to delivery — we guide you every step of the way.",
              )}
            </p>
            <div className="flex gap-4 justify-center md:justify-start">
              <Link
                href="#inquiry-form"
                className="bg-brand-gold text-brand-dark px-10 py-4 rounded-[3px] font-bold font-montserrat text-[0.9rem] inline-block hover:transform hover:-translate-y-0.5 transition-all shadow-[0_10px_20px_rgba(240,180,41,0.2)]"
              >
                {t("Start Your Order →")}
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* PROCESS STEPS */}
      <section className="max-w-[1280px] mx-auto px-6 py-16">
        <div className="text-center mb-12">
          <h2 className="font-montserrat text-[1.75rem] font-extrabold text-brand-dark mb-3.5">
            {t("7-Step Wholesale Process")}
          </h2>
          <div className="rt-section-divider center mb-4" />
          <p className="text-[#666] text-[0.9375rem] max-w-[600px] mx-auto leading-[1.7]">
            {t(
              "Follow these simple steps to place your wholesale order. Our sales team will support you throughout the entire process.",
            )}
          </p>
        </div>

        {/* Step 1 */}
        <div className="grid grid-cols-1 md:grid-cols-2 rounded-t-[8px] overflow-hidden border border-[#eee] border-b-0">
          <div className="bg-white p-12 flex flex-col justify-center">
            <div className="flex items-center gap-4 mb-5">
              <div className="bg-brand-red text-white font-montserrat text-[1.5rem] font-extrabold w-12 h-12 rounded-full flex items-center justify-center shrink-0">
                01
              </div>
              <h3 className="font-montserrat text-[1.2rem] font-extrabold text-brand-dark m-0">
                {t("Confirm Product Categories")}
              </h3>
            </div>
            <p className="text-[0.9375rem] text-[#555] leading-[1.8] mb-6">
              {t(
                "Choose from our three main product lines: Used Brand Clothes, Used Brand Shoes, or Used Brand Bags. You can also mix categories in a single container order. Tell us your target market and we will recommend the most suitable product mix for your region.",
              )}
            </p>
            <div className="flex gap-2.5 flex-wrap">
              <span className="bg-[#F5F5F0] border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Used Brand Clothes")}
              </span>
              <span className="bg-[#F5F5F0] border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Used Brand Shoes")}
              </span>
              <span className="bg-[#F5F5F0] border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Used Brand Bags")}
              </span>
            </div>
          </div>
          <div className="relative min-h-[280px]">
            <Image
              src="/img/order/step-categories.webp"
              alt={t(
                "RealismThrift Order Step 1 - Confirming Professional Wholesale Categories for Used Clothes, Shoes, and Bags Export",
              )}
              fill
              sizes="(min-width: 768px) 50vw, 100vw"
              className="object-cover"
            />
          </div>
        </div>

        {/* Step 2 */}
        <div className="grid grid-cols-1 md:grid-cols-2 border border-[#eee] border-b-0">
          <div className="relative min-h-[280px] order-2 md:order-1">
            <Image
              src="/img/order/step-quantity.webp"
              alt={t(
                "RealismThrift Order Step 2 - Determining Bulk Order Volume for 20ft or 40ft Container Shipment of Second Hand Fashion",
              )}
              fill
              sizes="(min-width: 768px) 50vw, 100vw"
              className="object-cover"
            />
          </div>
          <div className="bg-[#F5F5F0] p-12 flex flex-col justify-center order-1 md:order-2">
            <div className="flex items-center gap-4 mb-5">
              <div className="bg-brand-dark text-brand-gold font-montserrat text-[1.5rem] font-extrabold w-12 h-12 rounded-full flex items-center justify-center shrink-0">
                02
              </div>
              <h3 className="font-montserrat text-[1.2rem] font-extrabold text-brand-dark m-0">
                {t("Confirm Your Order Quantity")}
              </h3>
            </div>
            <p className="text-[0.9375rem] text-[#555] leading-[1.8] mb-6">
              {t(
                "Tell us how many bales of clothing, pairs of shoes or individual bags you need. We will confirm the minimum for your selection and quote a unit price for that quantity.",
              )}
            </p>
            <div className="flex gap-2.5 flex-wrap">
              <span className="bg-white border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Clothing from 100 bales")}
              </span>
              <span className="bg-white border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("1 × 20ft Container")}
              </span>
              <span className="bg-white border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("1 × 40ft Container")}
              </span>
            </div>
          </div>
        </div>

        {/* Step 3 */}
        <div className="grid grid-cols-1 md:grid-cols-2 border border-[#eee] border-b-0">
          <div className="bg-white p-12 flex flex-col justify-center">
            <div className="flex items-center gap-4 mb-5">
              <div className="bg-brand-red text-white font-montserrat text-[1.5rem] font-extrabold w-12 h-12 rounded-full flex items-center justify-center shrink-0">
                03
              </div>
              <h3 className="font-montserrat text-[1.2rem] font-extrabold text-brand-dark m-0">
                {t("Discuss Prices & Discounts")}
              </h3>
            </div>
            <p className="text-[0.9375rem] text-[#555] leading-[1.8] mb-6">
              {t(
                "Our professional sales team aims to respond to your quotation request within 12 hours. Prices are based on product category, grade, quantity, and destination port. Long-term partners enjoy additional discounts, priority loading, and dedicated account management.",
              )}
            </p>
            <div className="flex gap-2.5 flex-wrap">
              <span className="bg-[#F5F5F0] border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Price Quotation")}
              </span>
              <span className="bg-[#F5F5F0] border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Volume Discounts")}
              </span>
              <span className="bg-[#F5F5F0] border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Sample Orders Available")}
              </span>
            </div>
          </div>
          <div className="relative min-h-[280px]">
            <Image
              src="/img/order/step-prices.webp"
              alt={t(
                "RealismThrift Order Step 3 - Negotiating Competitive Wholesale Prices and Bulk Volume Discounts for Global Export",
              )}
              fill
              sizes="(min-width: 768px) 50vw, 100vw"
              className="object-cover"
            />
          </div>
        </div>

        {/* Step 4 */}
        <div className="grid grid-cols-1 md:grid-cols-2 border border-[#eee] border-b-0">
          <div className="relative min-h-[280px] order-2 md:order-1">
            <Image
              src="/img/order/step-quality.webp"
              alt={t(
                "RealismThrift Order Step 4 - Selecting A-Grade or B-Grade Branded Second Hand Wholesale Merchandise",
              )}
              fill
              sizes="(min-width: 768px) 50vw, 100vw"
              className="object-cover"
            />
          </div>
          <div className="bg-[#F5F5F0] p-12 flex flex-col justify-center order-1 md:order-2">
            <div className="flex items-center gap-4 mb-5">
              <div className="bg-brand-dark text-brand-gold font-montserrat text-[1.5rem] font-extrabold w-12 h-12 rounded-full flex items-center justify-center shrink-0">
                04
              </div>
              <h3 className="font-montserrat text-[1.2rem] font-extrabold text-brand-dark m-0">
                {t("Confirm Quality Grade")}
              </h3>
            </div>
            <p className="text-[0.9375rem] text-[#555] leading-[1.8] mb-6">
              {t(
                "We offer A-grade and B-grade products. A-grade items are selected for better resale condition, while minor signs of previous use may still appear. B-grade items may have visible imperfections but remain wearable or usable. All grades are clearly labeled and priced accordingly. We send you sample photos before you confirm.",
              )}
            </p>
            <div className="flex gap-2.5 flex-wrap">
              <span className="bg-white border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("A-Grade Selected")}
              </span>
              <span className="bg-white border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("B-Grade Value")}
              </span>
              <span className="bg-white border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Review order photos")}
              </span>
            </div>
          </div>
        </div>

        {/* Step 5 */}
        <div className="grid grid-cols-1 md:grid-cols-2 border border-[#eee] border-b-0">
          <div className="bg-white p-12 flex flex-col justify-center">
            <div className="flex items-center gap-4 mb-5">
              <div className="bg-brand-red text-white font-montserrat text-[1.5rem] font-extrabold w-12 h-12 rounded-full flex items-center justify-center shrink-0">
                05
              </div>
              <h3 className="font-montserrat text-[1.2rem] font-extrabold text-brand-dark m-0">
                {t("Confirm PI & Payment")}
              </h3>
            </div>
            <p className="text-[0.9375rem] text-[#555] leading-[1.8] mb-6">
              {t(
                "Once you confirm the product details, quantity, and price, we issue a Proforma Invoice (PI). We accept T/T bank transfer, Western Union, and other major payment methods. A 30% advance payment is required to begin production. The remaining 70% is paid before shipment.",
              )}
            </p>
            <div className="flex gap-2.5 flex-wrap">
              <span className="bg-[#F5F5F0] border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("T/T Bank Transfer")}
              </span>
              <span className="bg-[#F5F5F0] border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Western Union")}
              </span>
              <span className="bg-[#F5F5F0] border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("30% advance payment")}
              </span>
            </div>
          </div>
          <div className="relative min-h-[280px]">
            <Image
              src="/img/order/step-payment.webp"
              alt={t(
                "RealismThrift order step 5: confirming the pro forma invoice and paying the 30% advance",
              )}
              fill
              sizes="(min-width: 768px) 50vw, 100vw"
              className="object-cover"
            />
          </div>
        </div>

        {/* Step 6 */}
        <div className="grid grid-cols-1 md:grid-cols-2 border border-[#eee] border-b-0">
          <div className="relative min-h-[280px] order-2 md:order-1">
            <Image
              src="/img/order/step-production-inspection.webp"
              alt={t(
                "RealismThrift Order Step 6 - Professional Sorting, Packing, and Final Quality Inspection Before Bulk Loading",
              )}
              fill
              sizes="(min-width: 768px) 50vw, 100vw"
              className="object-cover"
            />
          </div>
          <div className="bg-[#F5F5F0] p-12 flex flex-col justify-center order-1 md:order-2">
            <div className="flex items-center gap-4 mb-5">
              <div className="bg-brand-dark text-brand-gold font-montserrat text-[1.5rem] font-extrabold w-12 h-12 rounded-full flex items-center justify-center shrink-0">
                06
              </div>
              <h3 className="font-montserrat text-[1.2rem] font-extrabold text-brand-dark m-0">
                {t("Production & Inspection")}
              </h3>
            </div>
            <p className="text-[0.9375rem] text-[#555] leading-[1.8] mb-6">
              {t(
                "After we confirm your advance payment, sorting, grading and packing usually take 7–14 days. Before loading, we send photos and videos of your packed order for approval.",
              )}
            </p>
            <div className="flex gap-2.5 flex-wrap">
              <span className="bg-white border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Usually 7–14 days to prepare")}
              </span>
              <span className="bg-white border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Pre-shipment photos and videos")}
              </span>
            </div>
          </div>
        </div>

        {/* Step 7 */}
        <div className="grid grid-cols-1 md:grid-cols-2 rounded-b-[8px] border border-[#eee] overflow-hidden">
          <div className="bg-white p-12 flex flex-col justify-center">
            <div className="flex items-center gap-4 mb-5">
              <div className="bg-brand-red text-white font-montserrat text-[1.5rem] font-extrabold w-12 h-12 rounded-full flex items-center justify-center shrink-0">
                07
              </div>
              <h3 className="font-montserrat text-[1.2rem] font-extrabold text-brand-dark m-0">
                {t("Shipment & After-Sales")}
              </h3>
            </div>
            <p className="text-[0.9375rem] text-[#555] leading-[1.8] mb-6">
              {t(
                "We handle all export documentation including commercial invoice, packing list, bill of lading, and certificate of origin. After delivery, our team is available to handle any quality concerns through fair negotiation and compensation.",
              )}
            </p>
            <div className="flex gap-2.5 flex-wrap">
              <span className="bg-[#F5F5F0] border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Export Documentation")}
              </span>
              <span className="bg-[#F5F5F0] border border-[#e0e0e0] text-[#333] px-3 py-1.5 rounded-sm text-[0.75rem] font-montserrat font-semibold">
                {t("Flexible Compensation")}
              </span>
            </div>
          </div>
          <div className="relative h-[260px] md:h-auto md:min-h-[280px]">
            <Image
              src="/images/hero/how-to-order-hero.webp"
              alt={t(
                "RealismThrift Ordering Step 7 - Global Shipment Logistics and Professional After-Sales Support for Wholesale Buyers",
              )}
              fill
              sizes="(min-width: 768px) 50vw, 100vw"
              className="object-cover object-[58%_52%] md:object-center"
            />
          </div>
        </div>
      </section>

      {/* CONTAINER SPECS */}
      <section className="bg-brand-dark py-16">
        <div className="rt-container max-w-[1280px]">
          <div className="text-center mb-10">
            <h2 className="font-montserrat text-[1.75rem] font-extrabold text-white mb-3.5">
              {t("Container Loading Reference")}
            </h2>
            <div className="rt-section-divider center mb-4" />
            <p className="text-white/65 text-[0.9375rem] max-w-[600px] mx-auto">
              {t(
                "Each figure estimates a container filled with one category. Actual loads and bale dimensions depend on the mix and compression. Confirm the packing plan with us before booking.",
              )}
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div className="bg-white/5 border border-white/10 rounded-[8px] p-8">
              <div className="flex items-center gap-4 mb-6">
                <div className="bg-brand-red text-white font-montserrat text-[1.1rem] font-extrabold px-4 py-2 rounded-[3px]">
                  {t("20ft Container")}
                </div>
              </div>
              <div className="space-y-3">
                <div className="flex justify-between items-center py-3 border-b border-white/10">
                  <span className="text-white/70 text-[0.875rem]">
                    {t("Used Clothes (45kg bales)")}
                  </span>
                  <span className="text-brand-gold font-montserrat font-bold text-[0.875rem]">
                    {t("~280 bales")}
                  </span>
                </div>
                <div className="flex justify-between items-center py-3 border-b border-white/10">
                  <span className="text-white/70 text-[0.875rem]">
                    {t("Mixed Brand Shoes")}
                  </span>
                  <span className="text-brand-gold font-montserrat font-bold text-[0.875rem]">
                    {t("~8,500 pairs")}
                  </span>
                </div>
                <div className="flex justify-between items-center py-3 border-b border-white/10">
                  <span className="text-white/70 text-[0.875rem]">
                    {t("Mixed Brand Bags")}
                  </span>
                  <span className="text-brand-gold font-montserrat font-bold text-[0.875rem]">
                    {t("~6,000 pcs")}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white/5 border border-white/10 rounded-[8px] p-8">
              <div className="flex items-center gap-4 mb-6">
                <div className="bg-brand-gold text-brand-dark font-montserrat text-[1.1rem] font-extrabold px-4 py-2 rounded-[3px]">
                  {t("40 ft high-cube container")}
                </div>
              </div>
              <div className="space-y-3">
                <div className="flex justify-between items-center py-3 border-b border-white/10">
                  <span className="text-white/70 text-[0.875rem]">
                    {t("Used Clothes (45kg bales)")}
                  </span>
                  <span className="text-brand-gold font-montserrat font-bold text-[0.875rem]">
                    {t("~580 bales")}
                  </span>
                </div>
                <div className="flex justify-between items-center py-3 border-b border-white/10">
                  <span className="text-white/70 text-[0.875rem]">
                    {t("Mixed Brand Shoes")}
                  </span>
                  <span className="text-brand-gold font-montserrat font-bold text-[0.875rem]">
                    {t("~19,000 pairs")}
                  </span>
                </div>
                <div className="flex justify-between items-center py-3 border-b border-white/10">
                  <span className="text-white/70 text-[0.875rem]">
                    {t("Mixed Brand Bags")}
                  </span>
                  <span className="text-brand-gold font-montserrat font-bold text-[0.875rem]">
                    {t("~14,000 pcs")}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* BALE SIZE TABLE */}
      <section className="max-w-[1280px] mx-auto px-6 py-16">
        <div className="rt-subsection-heading">
          <h2>{t("Bale & Sack Size Reference")}</h2>
          <div className="rt-section-divider" />
        </div>
        <div role="region" aria-label={t("Bale & Sack Size Reference")} tabIndex={0} className="overflow-x-auto rounded-[6px] shadow-[0_2px_8px_rgba(0,0,0,0.07)]">
          <table className="w-full border-collapse text-[0.8125rem] bg-white text-left font-open-sans">
            <thead>
              <tr className="bg-brand-dark text-white">
                <th className="p-3.5 px-4 font-montserrat font-semibold">
                  {t("Product")}
                </th>
                <th className="p-3.5 px-4 font-montserrat font-semibold">
                  {t("Weight (kg)")}
                </th>
                <th className="p-3.5 px-4 font-montserrat font-semibold">
                  {t("Length (cm)")}
                </th>
                <th className="p-3.5 px-4 font-montserrat font-semibold">
                  {t("Width (cm)")}
                </th>
                <th className="p-3.5 px-4 font-montserrat font-semibold">
                  {t("Height (cm)")}
                </th>
                <th className="p-3.5 px-4 font-montserrat font-semibold">
                  {t("Volume (m³)")}
                </th>
              </tr>
            </thead>
            <tbody>
              {/* Row 1 */}
              <tr className="border-b border-[#f0f0f0] bg-white">
                <td className="p-3 px-4 font-semibold text-brand-dark">
                  {t("Standard clothing bale")}
                </td>
                <td className="p-3 px-4 text-[#555]">45</td>
                <td className="p-3 px-4 text-[#555]">75</td>
                <td className="p-3 px-4 text-[#555]">40</td>
                <td className="p-3 px-4 text-[#555]"><bdo dir="ltr">35–40</bdo></td>
                <td className="p-3 px-4 text-[#555]"><bdo dir="ltr">{volumeFormat.formatRange(0.105, 0.12)}</bdo></td>
              </tr>
              {/* Row 2 */}
              <tr className="border-b border-[#f0f0f0] bg-[#fafafa]">
                <td className="p-3 px-4 font-semibold text-brand-dark">
                  {t("Small clothing bale")}
                </td>
                <td className="p-3 px-4 text-[#555]">25</td>
                <td className="p-3 px-4 text-[#555]">75</td>
                <td className="p-3 px-4 text-[#555]">35</td>
                <td className="p-3 px-4 text-[#555]">35</td>
                <td className="p-3 px-4 text-[#555]"><bdo dir="ltr">{volumeFormat.format(0.092)}</bdo></td>
              </tr>
              {/* Row 3 */}
              <tr className="border-b border-[#f0f0f0] bg-white">
                <td className="p-3 px-4 font-semibold text-brand-dark">
                  {t("Large clothing bale")}
                </td>
                <td className="p-3 px-4 text-[#555]">70</td>
                <td className="p-3 px-4 text-[#555]">75</td>
                <td className="p-3 px-4 text-[#555]">47</td>
                <td className="p-3 px-4 text-[#555]">55</td>
                <td className="p-3 px-4 text-[#555]"><bdo dir="ltr">{volumeFormat.format(0.194)}</bdo></td>
              </tr>
              {/* Row 4 */}
              <tr className="border-b border-[#f0f0f0] bg-[#fafafa]">
                <td className="p-3 px-4 font-semibold text-brand-dark">
                  {t("Shoes (mixed)")}
                </td>
                <td className="p-3 px-4 text-[#555]">25</td>
                <td className="p-3 px-4 text-[#555]">73</td>
                <td className="p-3 px-4 text-[#555]">60</td>
                <td className="p-3 px-4 text-[#555]">32</td>
                <td className="p-3 px-4 text-[#555]"><bdo dir="ltr">{volumeFormat.format(0.14)}</bdo></td>
              </tr>
              {/* Row 5 */}
              <tr className="border-b border-[#f0f0f0] bg-white">
                <td className="p-3 px-4 font-semibold text-brand-dark">
                  {t("Brand Shoes (40 pairs)")}
                </td>
                <td className="p-3 px-4 text-[#555]"><bdo dir="ltr">28–30</bdo></td>
                <td className="p-3 px-4 text-[#555]">90</td>
                <td className="p-3 px-4 text-[#555]">60</td>
                <td className="p-3 px-4 text-[#555]">30</td>
                <td className="p-3 px-4 text-[#555]"><bdo dir="ltr">{volumeFormat.format(0.162)}</bdo></td>
              </tr>
              {/* Row 6 */}
              <tr className="border-b border-[#f0f0f0] bg-[#fafafa]">
                <td className="p-3 px-4 font-semibold text-brand-dark">
                  {t("Bags (mixed)")}
                </td>
                <td className="p-3 px-4 text-[#555]">38</td>
                <td className="p-3 px-4 text-[#555]">112</td>
                <td className="p-3 px-4 text-[#555]">68</td>
                <td className="p-3 px-4 text-[#555]">30</td>
                <td className="p-3 px-4 text-[#555]"><bdo dir="ltr">{volumeFormat.format(0.228)}</bdo></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* PAYMENT & SHIPPING */}
      <section className="bg-brand-light py-16">
        <div className="rt-container max-w-[1280px]">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-12">
            <div>
              <div className="rt-subsection-heading">
                <h2>{t("Payment Methods")}</h2>
                <div className="rt-section-divider" />
              </div>
              <div className="bg-white rounded-[6px] p-5 mb-3.5 flex gap-4 items-start shadow-sm border border-transparent hover:border-brand-red/20 transition-all group">
                <div className="bg-brand-red/5 p-3 rounded-full shrink-0 group-hover:scale-110 transition-transform">
                  <Landmark className="w-6 h-6 text-brand-red" />
                </div>
                <div>
                  <div className="font-montserrat text-[0.875rem] font-bold text-brand-dark mb-1">
                    {t("T/T Bank Transfer")}
                  </div>
                  <div className="text-[0.8rem] text-[#666] leading-relaxed">
                    {t(
                      "Our usual terms are 30% of the order price in advance and the remaining 70% before shipment. The pro forma invoice includes our bank details.",
                    )}
                  </div>
                </div>
              </div>
              <div className="bg-white rounded-[6px] p-5 mb-3.5 flex gap-4 items-start shadow-sm border border-transparent hover:border-brand-red/20 transition-all group">
                <div className="bg-brand-red/5 p-3 rounded-full shrink-0 group-hover:scale-110 transition-transform">
                  <Wallet className="w-6 h-6 text-brand-red" />
                </div>
                <div>
                  <div className="font-montserrat text-[0.875rem] font-bold text-brand-dark mb-1">
                    {t("Western Union")}
                  </div>
                  <div className="text-[0.8rem] text-[#666] leading-relaxed">
                    {t(
                      "Available for smaller orders. Suitable for first-time buyers who prefer quick transfers.",
                    )}
                  </div>
                </div>
              </div>
              <div className="bg-white rounded-[6px] p-5 mb-3.5 flex gap-4 items-start shadow-sm border border-transparent hover:border-brand-red/20 transition-all group">
                <div className="bg-brand-red/5 p-3 rounded-full shrink-0 group-hover:scale-110 transition-transform">
                  <CreditCard className="w-6 h-6 text-brand-red" />
                </div>
                <div>
                  <div className="font-montserrat text-[0.875rem] font-bold text-brand-dark mb-1">
                    {t("Other Methods")}
                  </div>
                  <div className="text-[0.8rem] text-[#666] leading-relaxed">
                    {t(
                      "Contact our sales team to discuss alternative payment arrangements for large volume orders.",
                    )}
                  </div>
                </div>
              </div>
            </div>
            <div>
              <div className="rt-subsection-heading">
                <h2>{t("Shipping Options")}</h2>
                <div className="rt-section-divider" />
              </div>
              <div className="bg-white rounded-[6px] p-5 mb-3.5 flex gap-4 items-start shadow-sm border border-transparent hover:border-brand-gold/20 transition-all group">
                <div className="bg-brand-gold/5 p-3 rounded-full shrink-0 group-hover:scale-110 transition-transform">
                  <Ship className="w-6 h-6 text-brand-gold" />
                </div>
                <div>
                  <div className="font-montserrat text-[0.875rem] font-bold text-brand-dark mb-1">
                    {t("FCL (Full Container Load)")}
                  </div>
                  <div className="text-[0.8rem] text-[#666] leading-relaxed">
                    {t(
                      "20ft or 40ft containers. Lower cost per kg for large orders. We handle export documentation.",
                    )}
                  </div>
                </div>
              </div>
              <div className="bg-white rounded-[6px] p-5 mb-3.5 flex gap-4 items-start shadow-sm border border-transparent hover:border-brand-gold/20 transition-all group">
                <div className="bg-brand-gold/5 p-3 rounded-full shrink-0 group-hover:scale-110 transition-transform">
                  <Package className="w-6 h-6 text-brand-gold" />
                </div>
                <div>
                  <div className="font-montserrat text-[0.875rem] font-bold text-brand-dark mb-1">
                    {t("LCL (Less than Container)")}
                  </div>
                  <div className="text-[0.8rem] text-[#666] leading-relaxed">
                    {t(
                      "Share a container with other buyers. Suitable for smaller orders. Higher cost per kg but lower minimum.",
                    )}
                  </div>
                </div>
              </div>
              <div className="bg-white rounded-[6px] p-5 mb-3.5 flex gap-4 items-start shadow-sm border border-transparent hover:border-brand-gold/20 transition-all group">
                <div className="bg-brand-gold/5 p-3 rounded-full shrink-0 group-hover:scale-110 transition-transform">
                  <Plane className="w-6 h-6 text-brand-gold" />
                </div>
                <div>
                  <div className="font-montserrat text-[0.875rem] font-bold text-brand-dark mb-1">
                    {t("Air Freight")}
                  </div>
                  <div className="text-[0.8rem] text-[#666] leading-relaxed">
                    {t(
                      "Available for urgent small orders. Significantly higher cost. Contact us for air freight quotation.",
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* INQUIRY SECTION */}
      <section id="inquiry-form" className="py-20 bg-[#f9f9f9]">
        <div className="max-w-[900px] mx-auto px-4">
          <div className="bg-white border border-[#eee] rounded-[12px] shadow-[0_8px_40px_rgba(0,0,0,0.08)] overflow-hidden">
            <div className="bg-gradient-to-br from-[#C0392B] to-[#1A1A1A] p-10 text-center">
              <h2 className="font-montserrat text-[1.6rem] font-extrabold text-white mb-2.5">
                {t("Send Us Your Inquiry")}
              </h2>
              <p className="text-white/75 text-[0.9375rem] font-open-sans">
                {t(
                  "Request a wholesale price quotation. Our team speaks English, French, Spanish, and Swahili.",
                )}
              </p>
            </div>
            <div className="p-10">
              <InquiryForm
                locale={locale}
                messages={getClientMessages(locale, "form")}
                showWhatsApp
              />
            </div>
          </div>
        </div>
      </section>

      {/* FAQ SECTION */}
      <section id="faq" className="py-20 bg-white">
        <div className="max-w-[800px] mx-auto px-4">
          <div className="text-center mb-12">
            <h2 className="font-montserrat text-[2rem] md:text-[2.5rem] font-black text-brand-dark uppercase">
              {t("FREQUENTLY ASKED QUESTIONS")}
            </h2>
            <div className="rt-section-divider center" />
          </div>
          <div className="space-y-4">
            {[
              {
                q: t("What is the minimum order quantity?"),
                a: t(
                  "Clothing starts at 100 bales. Shoe minimums are 100 pairs for boots or selected brands, 200 for sneakers or sandals, and 500 for mixed lots. Bags start at 100 pieces per sorted category or 200 pieces for mixed lots.",
                ),
              },
              {
                q: t("How long does it take to receive my order?"),
                a: t(
                  "After we confirm your advance payment, order preparation usually takes 7–14 days. Estimated sea transit times are 20–35 days to Africa, 15–25 days to Southeast Asia and 20–30 days to the Middle East. Air freight is available for urgent orders.",
                ),
              },
              {
                q: t("Can I see the products before paying?"),
                a: t(
                  "Yes. We send detailed photos and videos of your specific order before you pay the balance. For first-time buyers, we can also send physical samples (shipping cost covered by buyer).",
                ),
              },
              {
                q: t("What quality grades do you offer?"),
                a: t(
                  "We primarily offer A-grade (selected resale condition, minor wear may exist) and B-grade (visible imperfections, still wearable or usable). All grades are clearly labeled and priced accordingly.",
                ),
              },
              {
                q: t("Do you handle customs clearance?"),
                a: t(
                  "We provide all export documentation (commercial invoice, packing list, bill of lading, certificate of origin). Import customs clearance in your country is the buyer's responsibility. We can recommend experienced customs brokers in major markets.",
                ),
              },
              {
                q: t("What happens if there is a quality issue?"),
                a: t(
                  "If you receive items that do not match the agreed grade, please send us photos and videos of the issue. Our team will review the claim and arrange fair compensation or replacement in your subsequent order.",
                ),
              },
            ].map((faq, idx) => (
              <details
                key={idx}
                className="group bg-white border border-[#eee] rounded-[6px] shadow-[0_2px_6px_rgba(0,0,0,0.04)] overflow-hidden [&_summary::-webkit-details-marker]:hidden"
              >
                <summary className="flex justify-between items-center p-5 px-6 font-montserrat font-bold text-[0.9375rem] text-brand-dark cursor-pointer select-none transition-all hover:bg-[#f9f9f9]">
                  {faq.q}
                  <span className="text-brand-red font-light text-[1.5rem] group-open:rotate-45 transition-transform">
                    +
                  </span>
                </summary>
                <div className="p-5 px-6 pt-0 text-[0.875rem] text-[#555] font-open-sans leading-[1.75] border-t border-[#f0f0f0] mt-[-1px]">
                  <div className="pt-4">{faq.a}</div>
                </div>
              </details>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
