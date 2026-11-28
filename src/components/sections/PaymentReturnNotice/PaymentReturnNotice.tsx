/**
 * v1.15.0 Story 3.6 (AC4, NFR-2, NFR-7) — powierzchnia stanów powrotu z 3DS,
 * które NIE są potwierdzeniem.
 *
 * Trzy stany, trzy różne komunikaty i trzy różne akcje. Żaden nie kończy się
 * ciszą ani optymistycznym „opłacone" bez potwierdzenia ze strony serwera.
 *
 * Komponent jest serwerowy: stan jest już rozstrzygnięty przez
 * `resolvePaymentReturn`, więc nie ma tu nic do odpytywania po stronie klienta.
 * Wszystkie teksty idą przez klucze i18n w namespace `payment_status`.
 */

import { getTranslations } from 'next-intl/server';

import {
  type BuyerMailDispatch,
  buyerMailNoticeKey,
  PAYMENT_RETURN_STATE_TABLE,
  type PaymentChargeFact,
  type PaymentReturnLifecycle,
  type PaymentReturnState,
  paymentChargeMessageKey,
  resolvePaymentReturnRow
} from '@/lib/checkout/payment-return-state';

export interface PaymentReturnNoticeProps {
  locale: string;
  result: Exclude<PaymentReturnState, { state: 'confirmed' }>;
  /** Ścieżka powrotu do koszyka dla stanów bez potwierdzonego pobrania. */
  cartHref: string;
  /**
   * Story 8.3 (AC1, ADR-233): czy pieniądze pobrano — z odczytu PSP po stronie
   * backendu. `null`/brak = nie dotyczy (bez dowodu własności koszyka).
   */
  charge?: PaymentChargeFact | null;
  chargeReason?: string | null;
  /** Story 8.3 fix R-1 (AC1): cykl życia z wyniku `resolvePaymentReturn`. */
  lifecycle?: PaymentReturnLifecycle;
  /**
   * Story 6.1 (AA-10): stan wiersza dyspozycji maila do kupującej z backendu
   * (`queued`/`sent`/`deferred`). `null`/brak ⇒ strona nie deklaruje wysyłki.
   */
  buyerMail?: BuyerMailDispatch | null;
}

/** Stan → wariant wizualny + rola ARIA. Jeden punkt mapowania, bez `default`. */
function presentationFor(state: PaymentReturnNoticeProps['result']['state']): {
  container: string;
  role: 'alert' | 'status';
} {
  switch (state) {
    case 'authentication_abandoned':
      return {
        container: 'border-warning-700 bg-warning-50 text-primary',
        role: 'alert'
      };
    case 'pending_confirmation':
      return {
        container: 'border-primary bg-tertiary text-primary',
        role: 'status'
      };
    case 'recovery_required':
      return {
        container: 'border-negative bg-negative/10 text-primary',
        role: 'alert'
      };
    case 'identifier_out_of_domain':
      return {
        container: 'border-negative bg-negative/10 text-primary',
        role: 'alert'
      };
    case 'return_refused':
      return {
        container: 'border-negative bg-negative/10 text-primary',
        role: 'alert'
      };
  }
}

export async function PaymentReturnNotice({
  locale,
  result,
  cartHref,
  charge,
  chargeReason,
  lifecycle,
  buyerMail
}: PaymentReturnNoticeProps) {
  const t = await getTranslations({ locale, namespace: 'payment_status' });
  const { container, role } = presentationFor(result.state);
  // Story 6.1 (FR-16, AD-67): stan powrotu = wiersz zamkniętej tabeli.
  const row = resolvePaymentReturnRow(result, charge ?? null, lifecycle ?? 'interrupted', chargeReason);
  const rowKey = PAYMENT_RETURN_STATE_TABLE[row].message_key;
  // Wiersze, których treść jest silniejsza niż treść stanu technicznego,
  // ZASTĘPUJĄ ją: `charged_without_order` (nigdy „nie pobraliśmy”, nigdy
  // „zapłać ponownie” — DW-15-390) i `never_started` (DW-15-352 p.3).
  const rowOwnsCopy = row === 'charged_without_order' || row === 'never_started';
  const keyBase = rowOwnsCopy ? rowKey : `return_${result.state}`;
  const mailKey = buyerMailNoticeKey(row, buyerMail);

  return (
    <section
      role={role}
      aria-live={role === 'alert' ? 'assertive' : 'polite'}
      data-testid="payment-return-notice"
      data-return-state={result.state}
      data-return-reason={'reason' in result ? result.reason : undefined}
      data-charge={charge ?? undefined}
      data-return-lifecycle={lifecycle}
      data-return-row={row}
      data-next-step={PAYMENT_RETURN_STATE_TABLE[row].next_step}
      className={`rounded-sm border p-6 ${container}`}
    >
      <h1 className="heading-md mb-2">{t(`${keyBase}.label`)}</h1>
      <p className="label-md mb-4">{t(`${keyBase}.body`)}</p>
      {!rowOwnsCopy ? (
        <p className="label-md mb-4" data-testid="payment-return-row">
          {t(`${rowKey}.body`)}
        </p>
      ) : null}
      <p className="label-md mb-4" data-testid="payment-return-next-step">
        {t(`${rowKey}.next_step`)}
      </p>
      {mailKey ? (
        <p className="label-md mb-4" data-testid="payment-return-buyer-mail" data-buyer-mail={buyerMail}>
          {t(mailKey)}
        </p>
      ) : null}
      {charge && !rowOwnsCopy ? (
        <p
          className="label-md mb-4 font-semibold"
          data-testid="payment-return-charge"
          data-charge={charge}
        >
          {t(paymentChargeMessageKey(charge))}
        </p>
      ) : null}
      <a
        href={row === 'charged_without_order' ? `/${locale}/pomoc` : cartHref}
        className="label-md inline-flex items-center rounded-sm border border-primary px-4 py-2 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {t(`${keyBase}.cta`)}
      </a>
    </section>
  );
}
