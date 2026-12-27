import type { CSSProperties, ImgHTMLAttributes } from "react";

const SANITY_WIDTHS = [384, 640, 828, 1080, 1200, 1600] as const;

export interface SanityImageProps
  extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "alt" | "width" | "height"> {
  src: string;
  alt: string;
  width?: number;
  height?: number;
  fill?: boolean;
  priority?: boolean;
  quality?: number;
}

function buildSanityUrl(src: string, targetWidth?: number, quality = 75): string {
  const url = new URL(src);
  const sourceWidth = Number(url.searchParams.get("w"));
  const sourceHeight = Number(url.searchParams.get("h"));

  // Preserve the aspect ratio and crop already chosen by urlForImage.
  if (targetWidth) {
    if (sourceWidth > 0 && sourceHeight > 0) {
      url.searchParams.set(
        "h",
        String(Math.max(1, Math.round((targetWidth * sourceHeight) / sourceWidth))),
      );
    }
    url.searchParams.set("w", String(targetWidth));
  }

  url.searchParams.set("q", String(quality));
  url.searchParams.set("auto", "format");
  return url.toString();
}

function buildSanitySrcSet(src: string, quality = 75): string {
  const sourceWidth = Number(new URL(src).searchParams.get("w"));
  const widths = new Set<number>();

  for (const candidate of SANITY_WIDTHS) {
    if (!(sourceWidth > 0) || candidate <= sourceWidth) {
      widths.add(candidate);
    }
  }
  if (sourceWidth > 0) {
    widths.add(sourceWidth);
  }

  return [...widths]
    .sort((a, b) => a - b)
    .map((w) => `${buildSanityUrl(src, w, quality)} ${w}w`)
    .join(", ");
}

export default function SanityImage({
  src,
  alt,
  width,
  height,
  fill = false,
  priority = false,
  quality = 75,
  sizes,
  style,
  loading,
  decoding,
  fetchPriority,
  ...props
}: SanityImageProps) {
  const isSanityCdn = src.startsWith("https://cdn.sanity.io/");
  const resolvedSrc = isSanityCdn ? buildSanityUrl(src, undefined, quality) : src;
  const resolvedSrcSet = isSanityCdn && sizes ? buildSanitySrcSet(src, quality) : undefined;
  const resolvedStyle: CSSProperties | undefined = fill
    ? { position: "absolute", height: "100%", width: "100%", inset: 0, ...style }
    : style;
  const resolvedLoading = priority ? (loading ?? "eager") : (loading ?? "lazy");
  const resolvedFetchPriority = priority ? (fetchPriority ?? "high") : fetchPriority;
  const resolvedDecoding = decoding ?? "async";

  return (
    // eslint-disable-next-line @next/next/no-img-element -- Serve Sanity CDN images directly with responsive srcset and local fallbacks without Vercel /_next/image.
    <img
      {...props}
      src={resolvedSrc}
      srcSet={resolvedSrcSet}
      sizes={resolvedSrcSet ? sizes : undefined}
      alt={alt}
      width={fill ? undefined : width}
      height={fill ? undefined : height}
      style={resolvedStyle}
      loading={resolvedLoading}
      decoding={resolvedDecoding}
      fetchPriority={resolvedFetchPriority}
    />
  );
}
