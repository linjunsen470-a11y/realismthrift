import { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  // Single source for /robots.txt. Keep /search crawlable so its noindex is read,
  // while blocking parameterized search queries from triggering dynamic SSR.
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', '/search?*'],
    },
    sitemap: 'https://www.realismthrift.com/sitemap.xml',
  };
}
