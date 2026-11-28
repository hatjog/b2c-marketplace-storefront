/**
 * v1.17.0 Story 6.1 (FR-16, AD-67, AA-10, DW-15-390/352/346) — render strony
 * powrotu z zamkniętej tabeli stanów: treść `charged`, dyspozycja maila
 * (`queued`/`sent`/`deferred`), koszyk nierozpoczęty, odmowa reinicjalizacji
 * (409 `payment_intent_in_flight`) i powód `no_payment_collection`.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import de from '../../../../../messages/de.json';
import en from '../../../../../messages/en.json';
import pl from '../../../../../messages/pl.json';
import ua from '../../../../../messages/ua.json';

const messages = { de, en, pl, ua };
type Locale = keyof typeof messages;
const LOCALES: Locale[] = ['pl', 'en', 'ua', 'de'];

function lookup(locale: Locale, key: string): string {
  const [group, field] = key.split('.');
  const value = (messages[locale].payment_status as Record<string, unknown>)[group] as
    | Record<string, string>
    | undefined;
  return value?.[field] ?? '';
}

vi.mock('next-intl/server', () => ({
  getTranslations:
    async ({ locale }: { locale: Locale }) =>
    (key: string) =>
      lookup(locale, key)
}));

const { PaymentReturnNotice } = await import('../PaymentReturnNotice');
const { paymentReinitRefusalMessageKey } = await import('@/lib/checkout/payment-return-state');

const CHARGED_NO_ORDER = {
  state: 'authentication_abandoned',
  reason: 'completion_produced_no_order'
} as const;

async function render(
  locale: Locale,
  props: Partial<Parameters<typeof PaymentReturnNotice>[0]> = {}
): Promise<string> {
  const element = await PaymentReturnNotice({
    locale,
    result: CHARGED_NO_ORDER,
    cartHref: `/${locale}/cart`,
    charge: 'charged',
    lifecycle: 'interrupted',
    ...props
  });
  return renderToStaticMarkup(element);
}

describe('Story 6.1 — PaymentReturnNotice z zamkniętej tabeli stanów', () => {
  it('DW-15-390: charged + completion bez zamówienia nie mówi „nie pobraliśmy” ani nie zachęca do ponownej płatności', async () => {
    for (const locale of LOCALES) {
      const html = await render(locale);
      expect(html).toContain('data-return-row="charged_without_order"');
      expect(html).toContain(lookup(locale, 'return_row_charged_without_order.label'));
      expect(html).toContain(lookup(locale, 'return_row_charged_without_order.body'));
      expect(html).not.toContain(lookup(locale, 'return_authentication_abandoned.body'));
      expect(html).not.toContain(lookup(locale, 'return_row_not_charged.body'));
    }
    expect(await render('pl')).not.toMatch(/Nie pobraliśmy/);
  });

  it('AC3: treść charged niesie obietnicę domknięcia zgodną z tabelą (recovery + kontakt z obsługą)', async () => {
    const html = await render('pl');
    expect(html).toContain(lookup('pl', 'return_row_charged_without_order.next_step'));
    expect(lookup('pl', 'return_row_charged_without_order.next_step')).toMatch(/obsług/);
    expect(lookup('pl', 'return_charge.charged')).not.toMatch(/dokończymy na podstawie/);
  });

  it.each(['queued', 'sent', 'deferred'] as const)(
    'AA-10: dyspozycja maila %s jest czytana z wiersza dyspozycji',
    async (dispatch) => {
      for (const locale of LOCALES) {
        const html = await render(locale, { buyerMail: dispatch });
        expect(html).toContain(`data-buyer-mail="${dispatch}"`);
        expect(html).toContain(lookup(locale, `return_buyer_mail.${dispatch}`));
        if (dispatch !== 'sent') {
          expect(html).not.toContain(lookup(locale, 'return_buyer_mail.sent'));
        }
      }
    }
  );

  it('AA-10: brak wiersza dyspozycji ⇒ strona NIE deklaruje wysyłki maila', async () => {
    for (const locale of LOCALES) {
      const html = await render(locale, { buyerMail: null });
      expect(html).not.toContain('data-buyer-mail=');
      expect(html).not.toContain(lookup(locale, 'return_buyer_mail.sent'));
      expect(html).not.toContain(lookup(locale, 'return_buyer_mail.queued'));
    }
  });

  it('mail nie jest renderowany dla wiersza bez kanału maila (not_charged)', async () => {
    const html = await render('pl', {
      result: { state: 'authentication_abandoned', reason: 'redirect_status_failed' },
      charge: 'not_charged',
      buyerMail: 'sent'
    });
    expect(html).toContain('data-return-row="not_charged"');
    expect(html).toContain(lookup('pl', 'return_row_not_charged.body'));
    expect(html).not.toContain('data-buyer-mail=');
  });

  it('DW-15-352: koszyk nigdy nierozpoczęty ma własny komunikat (nie „nie wiemy, czy pobrano”)', async () => {
    for (const locale of LOCALES) {
      const html = await render(locale, {
        result: { state: 'pending_confirmation', reason: 'awaiting_psp' },
        charge: 'unknown',
        chargeReason: 'no_payment_intent',
        lifecycle: 'never_started'
      });
      expect(html).toContain('data-return-row="never_started"');
      expect(html).toContain(lookup(locale, 'return_row_never_started.body'));
      expect(html).not.toContain(lookup(locale, 'return_charge.unknown'));
    }
  });

  it('R-3/4/5: unknown bez parametrów URL zachowuje ostrzeżenie PSP w 4 locale', async () => {
    for (const locale of LOCALES) {
      const html = await render(locale, {
        result: { state: 'pending_confirmation', reason: 'awaiting_psp' },
        charge: 'unknown', lifecycle: 'never_started'
      });
      expect(html).toContain('data-return-row="unfinished"');
      expect(html).toContain(lookup(locale, 'return_charge.unknown'));
      expect(html).not.toContain(lookup(locale, 'return_row_never_started.body'));
    }
  });

  it('R-9: kontakt z obsługą prowadzi do pomocy w locale kupującej', async () => {
    for (const locale of LOCALES) {
      expect(await render(locale)).toContain(`href="/${locale}/pomoc"`);
      expect(await render(locale, { charge: 'not_charged' })).toContain(`href="/${locale}/cart"`);
    }
  });

  it('DW-15-346: 409 payment_intent_in_flight i no_payment_collection mają nazwane klucze w 4 locale', () => {
    expect(paymentReinitRefusalMessageKey('payment_intent_in_flight')).toBe('return_reinit_refused.body');
    expect(paymentReinitRefusalMessageKey('no_payment_collection')).toBe(
      'return_no_payment_collection.body'
    );
    expect(paymentReinitRefusalMessageKey('something_else')).toBeNull();
    for (const locale of LOCALES) {
      expect(lookup(locale, 'return_reinit_refused.label')).toBeTruthy();
      expect(lookup(locale, 'return_reinit_refused.body')).toBeTruthy();
      expect(lookup(locale, 'return_no_payment_collection.label')).toBeTruthy();
      expect(lookup(locale, 'return_no_payment_collection.body')).toBeTruthy();
    }
  });
});
