/**
 * Story v1.17.0/6.4 AC3 (DW-15-195): `filterValidCartItems` odrzuca pozycje bez
 * wariantu — zarówno `variant: null`, jak i `variant: undefined`. Mutant
 * `item.variant !== null` przepuszcza `undefined` i ten test pęka.
 */
import type { HttpTypes } from '@medusajs/types';
import { describe, expect, it } from 'vitest';

import { filterValidCartItems } from '@/lib/helpers/filter-valid-cart-items';

type Item = { id: string; subtotal?: number | null; variant?: HttpTypes.StoreProductVariant | null };

const variant = { id: 'variant_01' } as HttpTypes.StoreProductVariant;

describe('filterValidCartItems', () => {
  it('odrzuca pozycję z variant: undefined', () => {
    const items: Item[] = [{ id: 'a', subtotal: 100, variant: undefined }];
    expect(filterValidCartItems(items)).toEqual([]);
  });

  it('odrzuca pozycję bez pola variant', () => {
    const items: Item[] = [{ id: 'a', subtotal: 100 }];
    expect(filterValidCartItems(items)).toEqual([]);
  });

  it('odrzuca pozycję z variant: null', () => {
    const items: Item[] = [{ id: 'a', subtotal: 100, variant: null }];
    expect(filterValidCartItems(items)).toEqual([]);
  });

  it('odrzuca pozycję bez subtotal', () => {
    const items: Item[] = [
      { id: 'a', subtotal: null, variant },
      { id: 'b', subtotal: undefined, variant }
    ];
    expect(filterValidCartItems(items)).toEqual([]);
  });

  it('przepuszcza pozycję kompletną (także subtotal 0)', () => {
    const items: Item[] = [
      { id: 'a', subtotal: 100, variant },
      { id: 'b', subtotal: 0, variant },
      { id: 'c', subtotal: 100, variant: undefined }
    ];
    expect(filterValidCartItems(items).map(i => i.id)).toEqual(['a', 'b']);
  });

  it('null/undefined lista → []', () => {
    expect(filterValidCartItems(null)).toEqual([]);
    expect(filterValidCartItems(undefined)).toEqual([]);
  });
});
