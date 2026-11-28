import { RichTextValidationError } from '@/components/rich-text/errors';
import { stripHtml } from '@/lib/helpers/text';
import type { BlogRichTextNode } from '@/types/blog';

/**
 * Story 6.5 (v1.17.0), AC2 / DW-15-046 — reader for the `structuredData.content_html`
 * mirror that `GP/portal/scripts/gp-config-sync-blog.ts` writes next to the native
 * Lexical `content` field.
 *
 * Measured cause of the blog-detail 404: the sync stores `content=null` whenever its
 * HTML→Lexical conversion fails, while the HTML mirror of the market-default locale is
 * still written. `toPayloadBlogPage` then fail-closed on `content=null` → `notFound()`
 * for an article whose text IS in Payload. This reader turns the mirror into the same
 * `BlogRichTextNode[]` the renderer already consumes.
 *
 * Not a mask: an empty or block-less mirror still throws `RichTextValidationError`, so a
 * post with NO text anywhere still resolves to `notFound()`. The mirror carries the
 * market-default locale only — the caller must use it ONLY for that locale (CAP-4).
 *
 * Deliberately small: block tags h1–h4, p, ul/ol>li, blockquote. Inline markup is reduced
 * to plain text (no raw HTML reaches the page — nothing is rendered via innerHTML).
 */
const BLOCK_RE = /<(h[1-4]|p|ul|ol|blockquote)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
const LI_RE = /<li\b[^>]*>([\s\S]*?)<\/li\s*>/gi;

function inlineText(html: string): string {
  return stripHtml(html).replace(/\s+/g, ' ').trim();
}

export function htmlMirrorToBlogRichText(html: unknown): BlogRichTextNode[] {
  if (typeof html !== 'string' || html.trim().length === 0) {
    throw new RichTextValidationError('content_html mirror is empty');
  }

  const nodes: BlogRichTextNode[] = [];
  for (const match of html.matchAll(BLOCK_RE)) {
    const tag = match[1].toLowerCase();
    const inner = match[2];

    if (tag === 'ul' || tag === 'ol') {
      const items = [...inner.matchAll(LI_RE)]
        .map(li => inlineText(li[1]))
        .filter(Boolean)
        .map(text => [{ type: 'text' as const, text }]);
      if (items.length > 0) {
        nodes.push({ type: tag === 'ol' ? 'ordered-list' : 'unordered-list', items });
      }
      continue;
    }

    const text = inlineText(inner);
    if (!text) continue;

    if (tag === 'p') {
      nodes.push({ type: 'paragraph', content: [{ type: 'text', text }] });
    } else if (tag === 'blockquote') {
      nodes.push({ type: 'blockquote', quote: text });
    } else {
      nodes.push({ type: `heading-${tag.slice(1)}` as 'heading-1', text });
    }
  }

  if (nodes.length === 0) {
    throw new RichTextValidationError('content_html mirror has no renderable blocks');
  }

  return nodes;
}
