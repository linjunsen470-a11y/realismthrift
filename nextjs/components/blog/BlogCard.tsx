import SanityImage from "@/components/blog/SanityImage";
import Link from "next/link";
import { ArrowRight, ClipboardList } from "lucide-react";
import { BlogPostCard } from "@/types";
import { TranslatedText } from "@/components/TranslatedText";
import { formatBlogDate } from "@/lib/blog";
import type { Locale } from "@/lib/i18n/routing";
import { getTranslator } from "@/lib/i18n/server";
import { hasUsableImageAsset, urlForImage } from "@/lib/sanity/image";

interface BlogCardProps {
  post: BlogPostCard;
  locale?: Locale;
  showAuthor?: boolean;
}

export function BlogCard({
  post,
  locale = "en",
  showAuthor = false,
}: BlogCardProps) {
  const t = getTranslator(locale);
  const title = <bdi lang="en" dir="ltr">{post.title}</bdi>;
  const thumbnailLabelId = `rt-news-thumb-${post._id}`;
  const imageUrl = hasUsableImageAsset(post.coverImage)
    ? urlForImage(post.coverImage).width(720).height(420).fit("crop").url()
    : null;

  return (
    <article className="rt-news-card">
      <Link
        href={`/blog/${post.slug}`}
        prefetch={false}
        className="rt-news-card-thumb"
        aria-labelledby={thumbnailLabelId}
      >
        <span id={thumbnailLabelId} className="rt-sr-only">
          <TranslatedText
            locale={locale}
            text="Read article: {title}"
            values={{ title }}
          />
        </span>
        {imageUrl ? (
          <SanityImage
            src={imageUrl}
            alt={post.coverImage?.alt || post.title}
            lang="en"
            dir="ltr"
            width={720}
            height={420}
            sizes="(min-width: 1100px) 33vw, (min-width: 768px) 50vw, 100vw"
            className="rt-news-card-image"
          />
        ) : (
          <div className="rt-news-card-thumb-fallback">
            <ClipboardList size={36} strokeWidth={2.1} />
          </div>
        )}
      </Link>
      <div className="rt-news-card-body">
        <div className="rt-news-card-meta">
          <span className="rt-news-card-category">
            {post.category?.title ? (
              <bdi lang="en" dir="ltr">{post.category.title}</bdi>
            ) : t("Blog")}
          </span>
          <time className="rt-news-card-date" dateTime={post.publishedAt}>
            {formatBlogDate(post.publishedAt, locale)}
          </time>
          {showAuthor && post.author?.name ? (
            <span className="rt-news-card-date">
              <TranslatedText
                locale={locale}
                text="By {author}"
                values={{ author: <bdi lang="en" dir="ltr">{post.author.name}</bdi> }}
              />
            </span>
          ) : null}
        </div>
        <h2 className="rt-news-card-title" lang="en" dir="ltr">
          <Link href={`/blog/${post.slug}`} prefetch={false}>{post.title}</Link>
        </h2>
        <p className="rt-news-card-excerpt" lang="en" dir="ltr">
          {post.excerpt}
        </p>
        <Link href={`/blog/${post.slug}`} prefetch={false} className="rt-news-card-link">
          {t("Read More")}{" "}
          <span className="rt-sr-only">
            <TranslatedText locale={locale} text="about {title}" values={{ title }} />
          </span>
          <ArrowRight size={15} strokeWidth={2.25} />
        </Link>
      </div>
    </article>
  );
}
