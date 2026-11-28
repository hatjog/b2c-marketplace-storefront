import { hasRemoteMatch } from 'next/dist/shared/lib/match-remote-pattern';

import { STOREFRONT_PLACEHOLDER_IMAGE_SRC } from './asset-reference';

/**
 * Story 6.5 (v1.17.0), AC1 / DW-15-199 / AD-74 — `next/image` must never take a whole SSR
 * page down because ONE data-driven URL is bad.
 *
 * `next/image` validates `src` inside render (`defaultLoader`, `getImgProps`) and THROWS on
 * a host outside `images.remotePatterns`, a protocol-relative URL, a non-URL relative path or
 * a src with leading/trailing whitespace. Measured on `/[locale]/sellers/kremidotyk`: one dead
 * `seller.logo` turned the page into SSR 500. On the prod build the same src does not throw but
 * the browser gets a broken image from `/_next/image` (400). Either way the image is lost; this
 * guard decides BEFORE render and degrades to the component's placeholder instead.
 *
 * The allowlist is NOT duplicated here and NOT loosened: `next.config.ts` publishes its own
 * resolved `images.remotePatterns` as `process.env.GP_IMAGE_REMOTE_PATTERNS` (build-time
 * inline), and matching reuses Next's own `hasRemoteMatch`, i.e. the same semantics as the
 * image optimizer. A src the optimizer would reject is a src this guard rejects.
 */

export interface ImageRemotePattern {
  protocol?: 'http' | 'https';
  hostname: string;
  port?: string;
  pathname?: string;
  search?: string;
}

function readConfiguredRemotePatterns(): ImageRemotePattern[] | null {
  // Must stay a literal `process.env.X` member access — Next inlines it at build time.
  const raw = process.env.GP_IMAGE_REMOTE_PATTERNS;
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ImageRemotePattern[]) : null;
  } catch {
    return [];
  }
}

const reported = new Set<string>();

function report(src: string, reason: string): void {
  const key = `${reason}:${src}`;
  if (reported.has(key)) return;
  reported.add(key);
  console.warn(`[image-src-guard] degraded image src to placeholder (${reason}): ${src}`);
}

/**
 * Returns a src that `next/image` can render without throwing, or `null` when the value
 * must degrade. `patterns` defaults to the allowlist published by `next.config.ts`; outside
 * a Next build (no published allowlist) remote hosts are not judged — there is no loader
 * there that could throw.
 */
export function guardImageSrc(
  value: unknown,
  patterns: ImageRemotePattern[] | null = readConfiguredRemotePatterns()
): string | null {
  if (typeof value !== 'string') return null;
  if (value.length === 0) return null;
  if (value.trim() !== value) {
    report(value, 'whitespace');
    return null;
  }
  if (value.startsWith('//')) {
    report(value, 'protocol-relative');
    return null;
  }
  if (value.startsWith('/')) return value;
  if (value.startsWith('data:') || value.startsWith('blob:')) return value;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    report(value, 'unparseable');
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    report(value, 'protocol');
    return null;
  }
  if (patterns === null) return value;
  if (!hasRemoteMatch([], patterns, url)) {
    report(value, 'host-not-allowlisted');
    return null;
  }
  return value;
}

/** Like {@link guardImageSrc} but always returns a renderable src (placeholder on degrade). */
export function guardImageSrcOrPlaceholder(
  value: unknown,
  fallback: string = STOREFRONT_PLACEHOLDER_IMAGE_SRC,
  patterns?: ImageRemotePattern[] | null
): string {
  return (patterns === undefined ? guardImageSrc(value) : guardImageSrc(value, patterns)) ?? fallback;
}
