/**
 * v1.15.0 Story 3.7 (AC1, AC2) — KARDYNALNOŚĆ MIERZONA NA WYRENDEROWANEJ
 * POWIERZCHNI.
 *
 * Test asertuje na RENDERZE, nie na sygnaturze: liczy elementy listy zamówień
 * i porównuje widoczne identyfikatory. Przywrócenie skalarnego propa
 * (`orderId: string`) albo redukcji `orderIds[0]` powoduje CZERWIEŃ — kolekcja
 * nie ma wtedy jak zostać wyrenderowana.
 *
 * Komunikaty pochodzą z REALNEGO `messages/pl.json`, więc test jest zarazem
 * kontrolą, że nowe klucze rozwiązują się we WŁAŚCIWYM namespace (`confirmation`).
 * Klucz w złym namespace daje w tym repo `500` — znana klasa defektu.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ConfirmationPageContent } from '../ConfirmationPageContent';

const messages = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../../../messages/pl.json', import.meta.url)), 'utf-8')
);

function render(node: React.ReactElement): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale="pl"
      messages={messages}
    >
      {node}
    </NextIntlClientProvider>
  );
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('powierzchnia potwierdzenia — kardynalność zakupu', () => {
  it('zakup z DWOMA zamówieniami renderuje DWA — z dwoma różnymi identyfikatorami', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{
          kind: 'collection',
          orderIds: ['order_aaa', 'order_bbb'],
          expectedOrderCount: 2
        }}
      />
    );

    // Dwa elementy listy — liczone na renderze, nie na propsie.
    expect(countOccurrences(html, 'data-order-id="order_aaa"')).toBe(1);
    expect(countOccurrences(html, 'data-order-id="order_bbb"')).toBe(1);
    expect(html).toContain('data-order-count="2"');
    expect(html).toContain('data-expected-order-count="2"');
    expect(html).toContain('data-cardinality="complete"');

    // Zgodna liczność NIE straszy kupującej banerem.
    expect(html).not.toContain('data-testid="confirmation-cardinality-notice"');
  });

  it('N = 1 nie zyskuje ceremonii: brak „zamówienie 1 z 1" i brak baneru liczności', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{ kind: 'collection', orderIds: ['order_solo'], expectedOrderCount: 1 }}
      />
    );

    expect(countOccurrences(html, 'data-order-id="order_solo"')).toBe(1);
    expect(html).not.toContain('data-testid="order-position-label"');
    expect(html).not.toContain('data-testid="purchase-order-count"');
    expect(html).not.toContain('data-testid="confirmation-cardinality-notice"');
  });

  it('sukces CZĘŚCIOWY (1 z 2) jest NAZWANY, a nie cichą krótszą listą', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{ kind: 'collection', orderIds: ['order_aaa'], expectedOrderCount: 2 }}
      />
    );

    expect(html).toContain('data-cardinality="partial"');
    expect(html).toContain('data-testid="confirmation-cardinality-notice"');
    // Liczby są w treści dla CZŁOWIEKA, nie tylko w atrybucie data-*.
    expect(html).toContain('1 z 2');
  });

  it('trzy wejścia dają TRZY odróżnialne wyniki (pełny / częściowy / brak zakupu)', () => {
    const full = render(
      <ConfirmationPageContent
        purchase={{ kind: 'collection', orderIds: ['a', 'b'], expectedOrderCount: 2 }}
      />
    );
    const partial = render(
      <ConfirmationPageContent
        purchase={{ kind: 'collection', orderIds: ['a'], expectedOrderCount: 2 }}
      />
    );
    const none = render(
      <ConfirmationPageContent purchase={{ kind: 'purchase_not_found', value: 'cart_x' }} />
    );

    const marks = [full, partial, none].map(html => {
      const match = /data-purchase-state="([a-z_]+)"[\s\S]*?data-cardinality="([a-z_]+)"/.exec(html);
      return match ? `${match[1]}/${match[2]}` : 'purchase_not_found/none';
    });

    expect(new Set(marks).size).toBe(3);
  });

  it('identyfikator spoza dziedziny jest BŁĘDEM z wyjściem, nie pustym ekranem (AD-19)', () => {
    const html = render(
      <ConfirmationPageContent purchase={{ kind: 'out_of_domain', value: 'zzz' }} />
    );

    expect(html).toContain('data-testid="confirmation-out-of-domain"');
    expect(html).toContain('role="alert"');
    expect(html).toContain(messages.confirmation.out_of_domain_title);
    expect(html).toContain(messages.confirmation.recovery_cta);
  });

  it('drill-down z linku zastanego jest NAZWANY, a nie udawany jako całość zakupu (AD-16)', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{ kind: 'drilldown', orderIds: ['order_from_email'], expectedOrderCount: null }}
      />
    );

    expect(html).toContain('data-testid="confirmation-drilldown-notice"');
    expect(html).toContain(messages.confirmation.drilldown_notice);
  });

  it('brak liczności w kontrakcie przy N > 1 jest NAZWANY, nie milcząco uznany za zgodność', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{ kind: 'collection', orderIds: ['a', 'b'], expectedOrderCount: null }}
      />
    );

    expect(html).toContain('data-cardinality="unknown_expected"');
    expect(html).toContain('data-testid="confirmation-cardinality-notice"');
  });

  // ── review-fix HIGH-3 ─────────────────────────────────────────────────────
  //
  // Awaria odczytu mostka miała do tej poprawki DOKŁADNIE TEN SAM render co
  // „takiego zakupu nie ma" — czyli kupująca po obciążeniu karty czytała
  // „link jest nieaktualny", gdy leżał backend. Ten test pęka po zwinięciu
  // `read_failed` z powrotem w `purchase_not_found`.
  it('PORAŻKA ODCZYTU ma własny render, inny niż „zakup nie istnieje" (AC3, AD-19)', () => {
    const readFailedHtml = render(
      <ConfirmationPageContent purchase={{ kind: 'read_failed', value: 'cart_123' }} />
    );
    const notFoundHtml = render(
      <ConfirmationPageContent purchase={{ kind: 'purchase_not_found', value: 'cart_123' }} />
    );

    expect(readFailedHtml).toContain('data-testid="confirmation-read-failed"');
    expect(readFailedHtml).toContain('data-purchase-state="read_failed"');
    expect(readFailedHtml).toContain(messages.confirmation.purchase_read_failed_title);

    // Kluczowe: NIE mówimy „link jest nieaktualny", gdy to my nie umieliśmy odczytać.
    expect(readFailedHtml).not.toContain(messages.confirmation.purchase_not_found_body);
    expect(readFailedHtml).not.toBe(notFoundHtml);
  });

  // ── review-fix MEDIUM-1 ───────────────────────────────────────────────────
  it('nagłówek startuje jako sukces i niesie SWÓJ ton w nośniku dla maszyny', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{ kind: 'collection', orderIds: ['a'], expectedOrderCount: 1 }}
      />
    );

    expect(html).toContain('data-hero-tone="success"');
    expect(html).toContain('data-testid="order-confirmed-success-mark"');
    expect(html).toContain('data-testid="order-confirmed-hero-title"');
  });

  it('żaden nowy komunikat nie jest literałem w kodzie — wszystkie klucze rozwiązują się w namespace confirmation', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{ kind: 'collection', orderIds: ['a', 'b'], expectedOrderCount: 3 }}
      />
    );

    // next-intl renderuje nierozwiązany klucz jako `confirmation.<key>`.
    expect(html).not.toMatch(/confirmation\.[a-z_]+/);
  });
});

/**
 * v1.16.0 Story 8.5 (AC1, FR-17, AD-16) — potwierdzenie pokazuje WSZYSTKIE N
 * zamówień order-setu, nie pierwsze. Mutant „tylko pierwsze"
 * (`orderIds.slice(0, 1)` w `ConfirmationPageContent`) czerwieni ten blok —
 * przebieg mutanta jest zapisany w evidence/8-5/mutant-only-first.json.
 */
describe('Story 8.5 — order-set N ≥ 2 renderuje wszystkie zamówienia', () => {
  const orderSet = ['order_f2_seller_a', 'order_f2_seller_b', 'order_f2_seller_c'];

  it('N = 3: każde zamówienie order-setu jest widoczne dokładnie raz', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{ kind: 'collection', orderIds: orderSet, expectedOrderCount: 3 }}
      />
    );

    const rendered = [...html.matchAll(/data-order-id="([^"]+)"/g)].map((match) => match[1]);
    expect(new Set(rendered)).toEqual(new Set(orderSet));
    for (const orderId of orderSet) {
      expect(countOccurrences(html, `data-order-id="${orderId}"`)).toBe(1);
    }
    expect(html).toContain('data-order-count="3"');
    expect(html).toContain('data-cardinality="complete"');
  });

  it('zamówienie spoza pozycji pierwszej nie znika (mutant „tylko pierwsze")', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{ kind: 'collection', orderIds: orderSet.slice(0, 2), expectedOrderCount: 2 }}
      />
    );

    expect(html).toContain('data-order-id="order_f2_seller_b"');
    expect(html).toContain('data-order-count="2"');
  });
});

/**
 * v1.16.0 Story 8.6 (AC1, AC2) — render nazywa CAŁY zbiór otwartych zamówień
 * i potwierdza cały zbiór zamówień. Mutant `openOrderIds.slice(0, 1)` w
 * komponencie czerwieni pierwszy przypadek; mutant `orderIds.slice(0, 1)` drugi.
 */
describe('Story 8.6 — stan terminalny dla wszystkich zamówień order-setu', () => {
  it('zakup niedomknięty: render wskazuje KAŻDE otwarte zamówienie, nie pokazuje sukcesu', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{
          kind: 'incomplete_order_set',
          value: 'cart_8_6',
          openOrderIds: ['order_open_b', 'order_open_c'],
          openOrders: [
            { orderId: 'order_open_b', displayId: 2001 },
            { orderId: 'order_open_c', displayId: 2002 }
          ]
        }}
      />
    );
    expect(html).toContain('data-testid="confirmation-incomplete-order-set"');
    expect(html).toContain('data-testid="confirmation-open-orders"');
    expect(html).toContain('data-open-order-count="2"');
    // Story 6.3: elementy zbioru identyfikowane numerem `display_id`, nie ULID-em.
    expect(countOccurrences(html, 'data-open-order-display-id="2001"')).toBe(1);
    expect(countOccurrences(html, 'data-open-order-display-id="2002"')).toBe(1);
    expect(html).not.toContain('data-testid="order-confirmed-success-mark"');
    expect(html).toContain(messages.confirmation.purchase_incomplete_open_orders_label);
  });

  it('zakup domknięty: potwierdzenie renderuje CAŁY zbiór zamówień (redukcja N→1 czerwieni)', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{ kind: 'collection', orderIds: ['order_set_a', 'order_set_b'], expectedOrderCount: 2 }}
      />
    );
    const rendered = [...html.matchAll(/data-order-id="([^"]+)"/g)].map((match) => match[1]);
    expect(new Set(rendered)).toEqual(new Set(['order_set_a', 'order_set_b']));
    expect(html).toContain('data-order-count="2"');
  });
});

/**
 * v1.17.0 Story 6.3 (AC1, AC2; DW-15-014, DW-15-344 p.1).
 *  - blok otwartych zamówień pokazuje `display_id` (ten sam co `/user/orders`
 *    i maile) i NIE ma w DOM ULID-a `order_01…` — mutant renderujący `orderId`
 *    czerwieni pierwszy przypadek;
 *  - order-set dwóch sprzedawców renderuje DWA zamówienia;
 *  - należne uprawnienia widoczne PER BUSINESS UNIT — mutant grupujący
 *    wszystko w jedną grupę czerwieni ostatni przypadek.
 */
import { EntitlementsByBusinessUnit } from '../EntitlementsByBusinessUnit';

describe('Story 6.3 — order-set z `display_id` i uprawnienia per business unit', () => {
  it('AC2: blok otwartych zamówień renderuje numer `display_id`, bez ULID `order_01` w DOM', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{
          kind: 'incomplete_order_set',
          value: 'cart_01STORY63',
          openOrderIds: ['order_01STORY63SELLERA', 'order_01STORY63SELLERB'],
          openOrders: [
            { orderId: 'order_01STORY63SELLERA', displayId: 1041 },
            { orderId: 'order_01STORY63SELLERB', displayId: 1042 }
          ]
        }}
      />
    );
    expect(html).not.toContain('order_01');
    expect(html).toContain('Zamówienie nr 1041');
    expect(html).toContain('Zamówienie nr 1042');
    expect(html).toContain('data-open-order-count="2"');
  });

  it('AC2: brak `display_id` z mostka ⇒ nazwany stan „numer niedostępny”, nie ULID', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{
          kind: 'incomplete_order_set',
          value: 'cart_01STORY63',
          openOrderIds: ['order_01STORY63MISSING'],
          openOrders: [{ orderId: 'order_01STORY63MISSING', displayId: null }]
        }}
      />
    );
    expect(html).not.toContain('order_01');
    expect(html).toContain('data-open-order-display-id="unknown"');
    expect(html).toContain(messages.confirmation.open_order_number_unavailable);
  });

  it('AC1: zakup u DWÓCH sprzedawców ⇒ DWA zamówienia na powierzchni (brak redukcji do 1)', () => {
    const html = render(
      <ConfirmationPageContent
        purchase={{
          kind: 'collection',
          orderIds: ['order_seller_a', 'order_seller_b'],
          expectedOrderCount: 2
        }}
      />
    );
    const rendered = new Set([...html.matchAll(/data-order-id="([^"]+)"/g)].map(m => m[1]));
    expect(rendered).toEqual(new Set(['order_seller_a', 'order_seller_b']));
    expect(html).toContain('data-cardinality="complete"');
  });

  it('AC1: uprawnienia widoczne PER BUSINESS UNIT (dwa salony = dwie grupy), bez kodu vouchera', () => {
    const html = render(
      <EntitlementsByBusinessUnit
        orderKey="order_seller_a"
        entitlements={[
          { status: 'ISSUED', salon_name: 'Salon Róża', seller_handle: 'salon-roza', product_name: 'Masaż 60 min' },
          { status: 'ISSUED', salon_name: 'Salon Róża', seller_handle: 'salon-roza', product_name: 'Manicure' },
          { status: 'ISSUED', salon_name: 'Studio Lilia', seller_handle: 'studio-lilia', product_name: 'Peeling' },
          { status: 'ISSUED', voucher_code: 'SECRET-CODE', product_name: 'Bez salonu' } as never
        ]}
      />
    );
    expect(html).toContain('data-business-unit-count="3"');
    expect(html).toMatch(/data-business-unit="salon-roza"[^>]*data-entitlement-count="2"/);
    expect(html).toMatch(/data-business-unit="studio-lilia"[^>]*data-entitlement-count="1"/);
    expect(html).toContain('data-business-unit="unknown"');
    expect(html).toContain('Salon Róża');
    expect(html).toContain('Studio Lilia');
    expect(html).toContain(messages.confirmation.entitlements_business_unit_unknown);
    expect(html).toContain(messages.confirmation.entitlements_by_business_unit_title);
    expect(html).not.toContain('SECRET-CODE');
  });

  it('brak uprawnień ⇒ sekcja nie renderuje się (bez pustej ceremonii)', () => {
    const html = render(
      <EntitlementsByBusinessUnit
        orderKey="order_x"
        entitlements={[]}
      />
    );
    expect(html).toBe('');
  });
});
