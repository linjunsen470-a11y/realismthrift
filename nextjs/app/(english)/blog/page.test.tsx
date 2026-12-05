import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const { getAllBlogPosts } = vi.hoisted(() => ({
  getAllBlogPosts: vi.fn(),
}));

vi.mock("@/lib/blog", () => ({
  getAllBlogPosts,
}));

vi.mock("@/app/internal-pages.css", () => ({}));

import BlogPage from "./page";

describe("BlogPage CMS failure handling", () => {
  it("renders the empty state when Sanity succeeds with zero posts", async () => {
    getAllBlogPosts.mockResolvedValueOnce([]);
    const html = renderToStaticMarkup(await BlogPage());
    expect(html).toContain("Buying guides coming soon");
    expect(html).not.toContain("Articles temporarily unavailable");
  });

  it("propagates Sanity errors so build and ISR do not cache an error page", async () => {
    getAllBlogPosts.mockRejectedValueOnce(new Error("Sanity unavailable"));
    await expect(BlogPage()).rejects.toThrow("Sanity unavailable");
  });
});
