import { describe, expect, it } from 'vitest';

import { getProgrammaticLandingData } from '@/lib/programmatic-landing';

import { buildProgrammaticLandingJsonLd, serializeJsonLd } from './programmaticLandingJsonLd';

describe('programmatic landing JSON-LD', () => {
  it('builds one graph with Place and ItemList and no undefined fields', () => {
    const data = getProgrammaticLandingData({
      locale: 'pl',
      locationSlug: 'warszawa',
      offerSlug: 'masaz'
    });

    expect(data).not.toBeNull();
    const jsonLd = buildProgrammaticLandingJsonLd(
      data!,
      'https://storefront.test/pl/l/warszawa/masaz'
    ) as { '@context': string; '@graph': Array<Record<string, unknown>> };

    expect(jsonLd['@context']).toBe('https://schema.org');
    expect(jsonLd['@graph']).toHaveLength(2);
    expect(jsonLd['@graph'][0]?.['@type']).toBe('Place');
    expect(jsonLd['@graph'][0]?.geo).toMatchObject({
      '@type': 'GeoCoordinates'
    });
    expect(jsonLd['@graph'][1]?.['@type']).toBe('ItemList');
    expect(JSON.stringify(jsonLd)).not.toContain('undefined');
  });

  // Story 6.5 (v1.17.0), AC3 / DW-15-117 — a fixture-fed landing on a market without
  // sales must not declare a commercial offer to search engines.
  it('emits ItemList/ListItem and no Offer/OfferCatalog/priceCurrency (DW-15-117)', () => {
    const data = getProgrammaticLandingData({
      locale: 'pl',
      locationSlug: 'warszawa',
      offerSlug: 'masaz'
    });
    const canonical = 'https://storefront.test/pl/l/warszawa/masaz';
    const jsonLd = buildProgrammaticLandingJsonLd(data!, canonical) as {
      '@graph': Array<Record<string, unknown>>;
    };
    const serialized = serializeJsonLd(jsonLd);

    expect(serialized).not.toMatch(/"@type":"(Offer|OfferCatalog|AggregateOffer)"/);
    expect(serialized).not.toContain('priceCurrency');
    expect(serialized).not.toContain('"seller"');

    const list = jsonLd['@graph'][1] as {
      itemListElement: Array<Record<string, unknown>>;
      numberOfItems: number;
    };
    expect(list.itemListElement.length).toBe(data!.featuredOffers.length);
    expect(list.numberOfItems).toBe(data!.featuredOffers.length);
    list.itemListElement.forEach((item, index) => {
      expect(item['@type']).toBe('ListItem');
      expect(item.position).toBe(index + 1);
      expect(typeof item.url).toBe('string');
    });
  });

  it('escapes JSON-LD serialization for script context', () => {
    const serialized = serializeJsonLd({
      '@context': 'https://schema.org',
      name: '<script>alert("x")</script> & test'
    });

    expect(serialized).toContain('\\u003cscript');
    expect(serialized).toContain('\\u0026');
    expect(serialized).not.toContain('<script>');
  });
});