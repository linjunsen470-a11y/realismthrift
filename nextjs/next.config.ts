import type {NextConfig} from 'next';

/**
 * CSP tuned for this site's runtime third parties:
 * - Next.js hydration / inline boot scripts
 * - GA4 and Google Ads (shared Google tag)
 * - Meta Pixel (fbevents.js + www.facebook.com/tr)
 * - TikTok Pixel (SDK and measurement requests)
 * - Sanity CDN images + draft/live API
 * - Google Maps embed on contact page
 *
 * next/font self-hosts fonts, so no fonts.googleapis.com entry is required.
 */
const scriptSources = [
  "'self'",
  "'unsafe-inline'",
  ...(process.env.NODE_ENV === 'development' ? ["'unsafe-eval'"] : []),
  'https://www.googletagmanager.com',
  'https://www.googleadservices.com',
  'https://www.google.com',
  'https://www.google-analytics.com',
  'https://connect.facebook.net',
  'https://analytics.tiktok.com',
];

// Google country endpoints for the sales markets listed on the contact page.
const regionalGoogleSources = [
  'com.ng', 'com.gh', 'co.ke', 'co.tz', 'com.et', 'sn', 'ci', 'cm', 'co.ug', 'co.mz',
  'com.vn', 'co.th', 'com.ph', 'co.id', 'com.my', 'com.kh', 'com.mm', 'la',
  'ae', 'com.sa', 'jo', 'com.lb', 'iq', 'ca', 'com.mx', 'com.br', 'com.co', 'com.pe', 'cl', 'com.ec',
  'co.uk', 'fr', 'de', 'pl', 'ro', 'com.ua', 'bg', 'hu', 'com.au', 'co.nz', 'com.pg', 'com.fj', 'com.sb',
].map(suffix => `https://*.google.${suffix}`);

const contentSecurityPolicy = [
  "default-src 'self'",
  [
    "script-src",
    ...scriptSources,
  ].join(' '),
  "style-src 'self' 'unsafe-inline'",
  [
    'img-src',
    "'self'",
    'data:',
    'blob:',
    'https://cdn.sanity.io',
    'https://*.google-analytics.com',
    'https://www.googletagmanager.com',
    'https://www.googleadservices.com',
    'https://*.g.doubleclick.net',
    'https://pagead2.googlesyndication.com',
    'https://www.facebook.com',
    'https://analytics.tiktok.com',
    'https://*.google.com',
    ...regionalGoogleSources,
    'https://*.googleapis.com',
    'https://*.gstatic.com',
  ].join(' '),
  "font-src 'self' data:",
  [
    'connect-src',
    "'self'",
    'https://www.googletagmanager.com',
    'https://www.googleadservices.com',
    'https://*.g.doubleclick.net',
    'https://pagead2.googlesyndication.com',
    'https://ad.doubleclick.net',
    'https://*.google.com',
    ...regionalGoogleSources,
    'https://www.google-analytics.com',
    'https://analytics.google.com',
    'https://*.google-analytics.com',
    'https://*.analytics.google.com',
    'https://connect.facebook.net',
    'https://www.facebook.com',
    'https://analytics.tiktok.com',
    'https://cdn.sanity.io',
    'https://*.api.sanity.io',
    'https://*.sanity.io',
    'wss://*.api.sanity.io',
  ].join(' '),
  [
    'frame-src',
    'https://www.googletagmanager.com',
    'https://www.google.com',
    'https://maps.google.com',
    'https://www.google.com/maps/',
  ].join(' '),
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  'upgrade-insecure-requests',
].join('; ');

const securityHeaders = [
  ...(process.env.VERCEL_ENV === 'preview'
    ? [{ key: 'X-Robots-Tag', value: 'noindex' }]
    : []),
  {key: 'Content-Security-Policy', value: contentSecurityPolicy},
  {key: 'X-Frame-Options', value: 'DENY'},
  {key: 'X-Content-Type-Options', value: 'nosniff'},
  {key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin'},
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=()',
  },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
];

const nextConfig: NextConfig = {
  experimental: { globalNotFound: true },
  env: {
    // Inline the same deployment environment into the browser bundle; no extra Vercel setting.
    NEXT_PUBLIC_META_ENVIRONMENT: process.env.VERCEL_ENV ?? 'development',
  },
  reactStrictMode: true,
  turbopack: {}, // Satisfies Next.js 16 requirements when webpack config is present
  typescript: {
    ignoreBuildErrors: false,
  },
  images: {
    minimumCacheTTL: 2678400,
    qualities: [75],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'cdn.sanity.io',
        port: '',
        pathname: '/images/**',
      },
    ],
  },
  async redirects() {
    // The Vercel apex-domain redirect must also use 308. A platform-level
    // temporary redirect runs before this permanent application fallback.
    return [
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'realismthrift.com' }],
        destination: 'https://www.realismthrift.com/:path*',
        permanent: true,
      },
      {
        source: '/images/about/story-3-clear.webp',
        destination: '/images/bags/second-hand-designer-bags-warehouse-inventory-pile.webp',
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
      ...['/images/:path*', '/img/:path*'].map(source => ({
        source,
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=3600, s-maxage=2592000, stale-while-revalidate=86400' },
        ],
      })),
      ...['/email-preferences/:path*', '/api/email-preferences/:path*', '/outreach/:path*', '/api/outreach/:path*', '/oauth/consent', '/api/mcp'].map(source => ({
        source,
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cache-Control', value: 'private, no-store' },
        ],
      })),
      ...['/outreach/:path*', '/oauth/consent'].map(source => ({
        source,
        headers: [
          // Native same-origin form POSTs need an Origin header for CSRF checks.
          { key: 'Referrer-Policy', value: 'same-origin' },
          // OAuth form redirects may visit only the configured identity providers.
          { key: 'Content-Security-Policy', value: contentSecurityPolicy.replace(
            "form-action 'self'",
            `form-action 'self' https://accounts.google.com ${new URL(process.env.SUPABASE_URL || 'https://tjbeeackrjpojejxhnzq.supabase.co').origin}`,
          ) },
        ],
      })),
      {
        source: '/oauth/consent',
        headers: [
          // Also supports the standard server-action fallback when JavaScript is unavailable.
          { key: 'Content-Security-Policy', value: contentSecurityPolicy.replace(
            "form-action 'self'",
            `form-action 'self' https://accounts.google.com ${new URL(process.env.SUPABASE_URL || 'https://tjbeeackrjpojejxhnzq.supabase.co').origin} https://chatgpt.com`,
          ) },
        ],
      },
    ];
  },
  output: 'standalone',
  webpack: (config, {dev}) => {
    // HMR can be disabled via DISABLE_HMR env var.
    // Do not modify—file watching is disabled to prevent flickering during agent edits.
    if (dev && process.env.DISABLE_HMR === 'true') {
      config.watchOptions = {
        ignored: /.*/,
      };
    }
    return config;
  },
};

export default nextConfig;
