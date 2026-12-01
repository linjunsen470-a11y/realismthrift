import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { BlogPostCard } from "@/types";
import { LatestBlogSection } from "./LatestBlogSection";

vi.mock("@/lib/sanity/live", () => ({ sanityFetch: vi.fn() }));

it("renders French card controls and a French date around the English article", () => {
  const post: BlogPostCard = {
    _id: "packing",
    title: "Packing guide",
    slug: "packing-guide",
    excerpt: "How we pack a bale.",
    publishedAt: "2026-01-12T23:00:00Z",
    _updatedAt: "2026-01-12T23:00:00Z",
    category: { _id: "guides", title: "Guides", slug: "guides", description: null },
    author: { name: "Editorial team", role: null, bio: null, avatar: null },
    coverImage: {
      _type: "image",
      asset: { _type: "reference", _ref: "image-0123456789abcdef0123456789abcdef01234567-720x420-jpg" },
      alt: "Packed bale",
    },
  };
  const html = renderToStaticMarkup(<LatestBlogSection locale="fr" posts={[post]} />);
  const thumbnail = html.match(/<img\b[^>]*>/)?.[0];
  expect(thumbnail).toContain('alt="Packed bale"');
  expect(thumbnail).toContain('lang="en"');
  expect(thumbnail).toContain('dir="ltr"');
  expect(html).toContain("Lire la suite");
  expect(html).toContain("Lire l’article");
  expect(html).toContain('<bdi lang="en" dir="ltr">Packing guide</bdi>');
  expect(html).toContain('href="/blog/packing-guide"');
  expect(html).toContain("12 janv. 2026");
});
