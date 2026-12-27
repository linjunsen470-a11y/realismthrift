import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SanityImage from "./SanityImage";

describe("SanityImage", () => {
  it("renders responsive Sanity CDN src and srcSet with preserved crop aspect ratio", () => {
    const html = renderToStaticMarkup(
      <SanityImage
        src="https://cdn.sanity.io/images/unxd1ije/production/sample-720x420.jpg?w=720&h=420&fit=crop"
        alt="Packed bale"
        width={720}
        height={420}
        sizes="(min-width: 1100px) 33vw, 100vw"
      />,
    );

    expect(html).not.toContain("/_next/image");
    expect(html).toContain('alt="Packed bale"');
    expect(html).toContain('sizes="(min-width: 1100px) 33vw, 100vw"');
    expect(html).toContain("q=75");
    expect(html).toContain("auto=format");
    expect(html).toContain("w=384&amp;h=224");
    expect(html).toContain("w=640&amp;h=373");
    expect(html).toContain("w=720&amp;h=420");
    expect(html).toContain("384w");
    expect(html).toContain("640w");
    expect(html).toContain("720w");
    expect(html).not.toContain("828w");
    expect(html).toContain('loading="lazy"');
    expect(html).not.toMatch(/fetchpriority=/i);
  });

  it("omits srcSet when sizes is not provided for fixed-size Sanity avatars", () => {
    const html = renderToStaticMarkup(
      <SanityImage
        src="https://cdn.sanity.io/images/unxd1ije/production/author-120x120.jpg?w=120&h=120&fit=crop"
        alt="Editorial team"
        width={64}
        height={64}
      />,
    );

    expect(html).not.toContain("/_next/image");
    expect(html).toContain("q=75");
    expect(html).toContain("auto=format");
    expect(html).not.toMatch(/srcset=/i);
    expect(html).not.toContain("sizes=");
  });

  it("serves local fallback images directly without srcSet or /_next/image", () => {
    const html = renderToStaticMarkup(
      <SanityImage
        src="/img/blog-inner.webp"
        alt="Blog fallback"
        fill
        sizes="(max-width: 768px) 100vw, 896px"
      />,
    );

    expect(html).toContain('src="/img/blog-inner.webp"');
    expect(html).not.toContain("/_next/image");
    expect(html).not.toMatch(/srcset=/i);
    expect(html).not.toContain("sizes=");
  });

  it("applies eager loading and high fetch priority when priority is set", () => {
    const html = renderToStaticMarkup(
      <SanityImage
        src="https://cdn.sanity.io/images/unxd1ije/production/hero-1600x700.jpg?w=1600&h=700&fit=crop"
        alt="Hero cover"
        fill
        sizes="(max-width: 768px) 100vw, 896px"
        priority
      />,
    );

    expect(html).toContain('loading="eager"');
    expect(html).toMatch(/fetchpriority="high"/i);
    expect(html).toContain('decoding="async"');
    expect(html).toContain("1600w");
  });

  it("sets absolute fill positioning styles and omits width/height attributes", () => {
    const html = renderToStaticMarkup(
      <SanityImage
        src="/img/blog-inner.webp"
        alt="Fill test"
        fill
        width={1200}
        height={600}
        className="object-cover"
      />,
    );

    expect(html).toContain("position:absolute");
    expect(html).toContain("height:100%");
    expect(html).toContain("width:100%");
    expect(html).toContain("inset:0");
    expect(html).not.toContain(" width=");
    expect(html).not.toContain(" height=");
    expect(html).toContain('class="object-cover"');
  });
});
