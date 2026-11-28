// @chrome-manifest: W6-08 (renderuje <MiniCartDrawer> — chrome mini-cart-drawer)
/**
 * Story v1.17.0/6.4 AC2 (DW-15-193, AD-74, kontrola ujemna KU-74.4): w oknie
 * optymistycznym mini-cart pokazuje kwotę BRUTTO.
 *
 * Fixture odtwarza dokładnie to, co PDP (`ProductDetailsHeader.handleAddToCart`)
 * wstawia do koszyka: `subtotal` = cena bez podatku (NETTO), `total` = cena z
 * podatkiem (BRUTTO), brak `unit_price`. PL, 23% VAT: 100 zł netto / 123 zł brutto.
 * Mutant „netto” (cena z `subtotal`) renderuje 100 zł — test pęka.
 */
import type { HttpTypes } from '@medusajs/types';
import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { MiniCartDrawer } from '@/components/organisms/MiniCartDrawer/MiniCartDrawer';
import { mapMiniCartItems, miniCartSubtotalMinor, toMajor } from '@/lib/helpers/mini-cart-items';
import { applyOptimisticAdd } from '@/lib/helpers/cart-state';
import { buildOptimisticLineItemId } from '@/lib/helpers/optimistic-line-item';
import type { CartState, StoreCartLineItemOptimisticUpdate } from '@/types/cart';

import medusaTotals from './__fixtures__/medusa-cart-totals.json';

const messages = {
  mini_cart: {
    aria_label: 'Koszyk',
    title: 'Koszyk',
    close: 'Zamknij',
    empty_title: 'Pusto',
    empty_cta: 'Wróć',
    remove: 'Usuń',
    discount: 'Rabat',
    discount_placeholder: 'Kod',
    apply: 'Zastosuj',
    subtotal: 'Suma',
    total: 'Razem',
    shipping_estimate: 'Dostawa',
    checkout: 'Do kasy',
    continue_shopping: 'Kontynuuj'
  },
  common: { loading: 'Ładowanie' }
};

const NET = 10000;
const GROSS = 12300;

function optimisticItem(): StoreCartLineItemOptimisticUpdate {
  return {
    id: buildOptimisticLineItemId('variant_01STORY64'),
    product_title: 'Voucher SPA',
    quantity: 1,
    subtotal: NET,
    total: GROSS,
    tax_total: GROSS - NET,
    variant_id: 'variant_01STORY64',
    variant: { id: 'variant_01STORY64' } as HttpTypes.StoreProductVariant
  };
}

function optimisticCart(): CartState {
  // Tak, jak `CartProvider.handleAddToCart` liczy sumy: item_subtotal = Σ subtotal (NETTO).
  return {
    id: 'cart_01STORY64',
    currency_code: 'pln',
    items: [optimisticItem()],
    item_subtotal: NET,
    total: GROSS,
    tax_total: GROSS - NET
  } as unknown as CartState;
}

function render(cart: CartState): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="pl" messages={messages}>
      <MiniCartDrawer
        open
        items={mapMiniCartItems(cart, 'Produkt')}
        subtotal={toMajor(miniCartSubtotalMinor(cart))}
        currency="PLN"
        locale="pl"
        onClose={() => {}}
      />
    </NextIntlClientProvider>
  );
}

function textOf(html: string, testId: string): string {
  const match = html.match(new RegExp(`data-testid="${testId}"[^>]*>([^<]*)<`));
  return (match?.[1] ?? '').replace(/\s+/g, ' ').trim();
}

describe('MiniCartDrawer — okno optymistyczne pokazuje brutto', () => {
  it('cena jednostkowa pozycji optymistycznej to brutto (123 zł), nie netto (100 zł)', () => {
    const html = render(optimisticCart());
    expect(html).toMatch(/1 ×\s*123\s*zł/);
    expect(html).not.toMatch(/1 ×\s*100\s*zł/);
  });

  it('suma (Razem) w oknie optymistycznym to brutto', () => {
    const html = render(optimisticCart());
    expect(textOf(html, 'mini-cart-total')).toMatch(/^123\s*zł$/);
  });

  it('przycisk „Usuń” pozycji optymistycznej jest wyłączony (DW-15-192)', () => {
    const html = render(optimisticCart());
    const id = buildOptimisticLineItemId('variant_01STORY64');
    expect(html).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*data-testid="mini-cart-remove-${id}"`));
  });

  it('applyOptimisticAdd bez koszyka nie buduje stanu (R-5, DW-15-196)', () => {
    expect(applyOptimisticAdd(null, optimisticItem(), 'pln')).toBeNull();
  });
});

/**
 * Review 6.4 R-1/R-2/R-4: kwoty pozycji z API pochodzą z realnego
 * `decorateCartTotals` Medusy (fixtura generowana, nie pisana ręcznie):
 * `subtotal`/`item_subtotal` są NETTO także na rynku z cenami brutto.
 */
type FixtureKey = keyof typeof medusaTotals.carts;

function apiCart(key: FixtureKey): CartState {
  return structuredClone(medusaTotals.carts[key]) as unknown as CartState;
}

describe('MiniCartDrawer — brutto przed i po refreshCart (realny kształt Medusy)', () => {
  it('fixtura: API zwraca item_subtotal NETTO na rynku brutto (warunek testu)', () => {
    expect(apiCart('tax_inclusive_qty1').item_subtotal).toBe(NET);
  });

  it.each(['tax_inclusive', 'tax_exclusive_with_address'] as const)(
    'rynek %s: okno optymistyczne i stan po refreshCart pokazują to samo brutto 123 zł',
    market => {
      const before = render(optimisticCart());
      const after = render(apiCart(`${market}_qty1`));
      expect(textOf(after, 'mini-cart-total')).toMatch(/^123\s*zł$/);
      expect(textOf(after, 'mini-cart-total')).toBe(textOf(before, 'mini-cart-total'));
      expect(after).toMatch(/1 ×\s*123\s*zł/);
      expect(after).not.toMatch(/disabled=""[^>]*data-testid="mini-cart-remove-cali_01STORY64"/);
    }
  );

  it.each(['tax_inclusive', 'tax_exclusive_with_address'] as const)(
    'rynek %s: ponowne dodanie wariantu z koszyka (prawdziwe id) daje 246 zł brutto, jak po refreshCart',
    market => {
      const optimistic = applyOptimisticAdd(apiCart(`${market}_qty1`), optimisticItem(), 'pln');
      expect(optimistic?.items?.[0]?.id).toBe('cali_01STORY64');
      const html = render(optimistic as CartState);
      expect(html).toMatch(/2 ×\s*123\s*zł/);
      expect(textOf(html, 'mini-cart-total')).toMatch(/^246\s*zł$/);
      expect(textOf(html, 'mini-cart-total')).toBe(
        textOf(render(apiCart(`${market}_qty2`)), 'mini-cart-total')
      );
    }
  );
});
