import { describe, expect, it } from 'vitest';

import { guardImageSrc, guardImageSrcOrPlaceholder } from './image-src-guard';

// Story 6.5 (v1.17.0), AC1 / DW-15-199.
const patterns = [
  { protocol: 'https' as const, hostname: 'images.unsplash.com' },
  { protocol: 'http' as const, hostname: 'localhost' },
];

describe('guardImageSrc', () => {
  it.each([
    ['https://images.unsplash.com/a.jpg'],
    ['http://localhost:9002/static/a.jpg'],
    ['/images/placeholder.svg'],
    ['/api/runtime-market-assets/bonbeauty/assets/a.png'],
    ['data:image/png;base64,AAAA'],
  ])('keeps a renderable src: %s', src => {
    expect(guardImageSrc(src, patterns)).toBe(src);
  });

  it.each([
    ['https://kremidotyk.pl/logo.jpg', 'host outside allowlist'],
    ['http://images.unsplash.com/a.jpg', 'protocol differs from pattern'],
    ['//images.unsplash.com/a.jpg', 'protocol-relative'],
    ['kremidotyk.pl/logo.jpg', 'non-URL relative path'],
    [' https://images.unsplash.com/a.jpg', 'leading whitespace'],
    ['ftp://images.unsplash.com/a.jpg', 'non-http protocol'],
    ['', 'empty'],
  ])('degrades %s (%s)', src => {
    expect(guardImageSrc(src, patterns)).toBeNull();
  });

  it('degrades non-string values', () => {
    expect(guardImageSrc(null, patterns)).toBeNull();
    expect(guardImageSrc(undefined, patterns)).toBeNull();
    expect(guardImageSrc(42, patterns)).toBeNull();
  });

  it('with an EMPTY allowlist every remote host degrades (no implicit catch-all)', () => {
    expect(guardImageSrc('https://images.unsplash.com/a.jpg', [])).toBeNull();
  });

  it('placeholder variant returns the storefront placeholder on degrade', () => {
    expect(guardImageSrcOrPlaceholder('https://evil.example/x.jpg', undefined, patterns)).toBe(
      '/images/placeholder.svg'
    );
    expect(guardImageSrcOrPlaceholder('https://images.unsplash.com/a.jpg', undefined, patterns)).toBe(
      'https://images.unsplash.com/a.jpg'
    );
  });
});
