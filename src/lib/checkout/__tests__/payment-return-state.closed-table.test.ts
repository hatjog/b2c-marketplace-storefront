/**
 * v1.17.0 Story 6.1 (FR-16 T1, AD-67, DW-15-390) — zamknięta tabela stanów
 * powrotu z płatności. Każdy stan resolvera trafia do DOKŁADNIE jednego wiersza;
 * krok testu per wiersz; `charged` nigdy nie współwystępuje z komunikatem
 * „Nie pobraliśmy żadnych środków”.
 *
 * Kontrola klasy L: ten plik był czerwony przed naprawą (brak tabeli i
 * mapowania `completion_produced_no_order` + `charged` na „pobranie bez
 * zamówienia”) — przebieg w `evidence/6-1/red-green-resolver.md`.
 */
import { describe, expect, it } from 'vitest';

import de from '../../../../messages/de.json';
import en from '../../../../messages/en.json';
import pl from '../../../../messages/pl.json';
import ua from '../../../../messages/ua.json';
import {
  PAYMENT_RETURN_ROWS,
  PAYMENT_RETURN_STATE_TABLE,
  type PaymentChargeFact,
  type PaymentReturnLifecycle,
  type PaymentReturnState,
  resolvePaymentReturnRow
} from '../payment-return-state';

const messages = { pl, en, ua, de } as const;
const NOT_CHARGED_CLAIM = /Nie pobraliśmy żadnych środków|środki nie zostały pobrane|nic nie zostało pobrane|nothing was taken/i;

type Case = {
  result: PaymentReturnState;
  charge: PaymentChargeFact | null;
  lifecycle: PaymentReturnLifecycle;
};

const ALL_STATES: PaymentReturnState[] = [
  { state: 'confirmed', orderIds: ['order_1'], reentry: false },
  { state: 'authentication_abandoned', reason: 'redirect_status_failed' },
  { state: 'authentication_abandoned', reason: 'completion_produced_no_order' },
  { state: 'pending_confirmation', reason: 'awaiting_psp' },
  { state: 'pending_confirmation', reason: 'return_interrupted' },
  { state: 'pending_confirmation', reason: 'completion_failed' },
  { state: 'pending_confirmation', reason: 'psp_not_terminal' },
  { state: 'pending_confirmation', reason: 'completion_in_progress' },
  { state: 'recovery_required', reason: 'bridge_read_failed' },
  { state: 'recovery_required', reason: 'incomplete_order_set' },
  { state: 'return_refused', reason: 'payment_intent_mismatch' },
  { state: 'identifier_out_of_domain' }
];
const CHARGES: Array<PaymentChargeFact | null> = ['charged', 'not_charged', 'unknown', null];
const LIFECYCLES: PaymentReturnLifecycle[] = ['success', 'interrupted', 'never_started'];

describe('Story 6.1 — zamknięta tabela stanów powrotu (FR-16)', () => {
  it('tabela ma dokładnie 4 wiersze FR-16 + stan koszyka nierozpoczętego', () => {
    expect([...PAYMENT_RETURN_ROWS].sort()).toEqual(
      ['charged_without_order', 'never_started', 'not_charged', 'success', 'unfinished'].sort()
    );
    expect(Object.keys(PAYMENT_RETURN_STATE_TABLE).sort()).toEqual([...PAYMENT_RETURN_ROWS].sort());
  });

  it('każde wejście (stan × fakt pobrania × cykl) mapuje się na dokładnie jeden wiersz tabeli', () => {
    for (const result of ALL_STATES) {
      for (const charge of CHARGES) {
        for (const lifecycle of LIFECYCLES) {
          const row = resolvePaymentReturnRow(result, charge, lifecycle);
          expect(PAYMENT_RETURN_ROWS).toContain(row);
        }
      }
    }
  });

  it('wiersz sukces: charged + zamówienia ⇒ success (ekran + mail potwierdzenia)', () => {
    const row = resolvePaymentReturnRow(ALL_STATES[0], 'charged', 'success');
    expect(row).toBe('success');
    expect(PAYMENT_RETURN_STATE_TABLE.success.next_step).toBe('none');
    expect(PAYMENT_RETURN_STATE_TABLE.success.channels).toEqual(['screen', 'confirmation_mail']);
  });

  it('wiersz 3DS odrzucony bez pobrania: not_charged ⇒ not_charged (ekran, ponów bez drugiego obciążenia)', () => {
    const row = resolvePaymentReturnRow(
      { state: 'authentication_abandoned', reason: 'redirect_status_failed' },
      'not_charged',
      'interrupted'
    );
    expect(row).toBe('not_charged');
    expect(PAYMENT_RETURN_STATE_TABLE.not_charged.next_step).toBe('retry_without_second_charge');
    expect(PAYMENT_RETURN_STATE_TABLE.not_charged.channels).toEqual(['screen']);
  });

  it('DW-15-390: completion bez zamówienia po obciążeniu ⇒ charged_without_order (ekran + mail do kupującej)', () => {
    const row = resolvePaymentReturnRow(
      { state: 'authentication_abandoned', reason: 'completion_produced_no_order' },
      'charged',
      'interrupted'
    );
    expect(row).toBe('charged_without_order');
    expect(PAYMENT_RETURN_STATE_TABLE.charged_without_order.next_step).toBe(
      'recovery_auto_close_and_support'
    );
    expect(PAYMENT_RETURN_STATE_TABLE.charged_without_order.channels).toEqual(['screen', 'buyer_mail']);
  });

  it('wiersz niedokończona: requires_action / fakt nieznany ⇒ unfinished (dokończ albo ponów)', () => {
    expect(
      resolvePaymentReturnRow(
        { state: 'pending_confirmation', reason: 'return_interrupted' },
        'not_charged',
        'interrupted'
      )
    ).toBe('unfinished');
    // Fakt nieznany przy porzuconym 3DS NIE wolno podać jako „nie pobrano”.
    expect(
      resolvePaymentReturnRow(
        { state: 'authentication_abandoned', reason: 'redirect_status_failed' },
        'unknown',
        'interrupted'
      )
    ).toBe('unfinished');
    expect(PAYMENT_RETURN_STATE_TABLE.unfinished.next_step).toBe(
      'finish_or_retry_without_second_charge'
    );
  });

  it('DW-15-352: koszyk nigdy nierozpoczęty ma własny wiersz, nie „nie wiemy, czy pobrano”', () => {
    expect(
      resolvePaymentReturnRow(
        { state: 'pending_confirmation', reason: 'awaiting_psp' },
        'not_charged',
        'never_started'
      )
    ).toBe('never_started');
  });

  it('charged NIGDY nie mapuje się na wiersz z komunikatem „nie pobraliśmy” — w żadnym locale', () => {
    for (const result of ALL_STATES) {
      for (const lifecycle of LIFECYCLES) {
        const row = resolvePaymentReturnRow(result, 'charged', lifecycle);
        expect(['success', 'charged_without_order']).toContain(row);
        for (const locale of Object.keys(messages) as Array<keyof typeof messages>) {
          const copy = (messages[locale].payment_status as Record<string, unknown>)[
            PAYMENT_RETURN_STATE_TABLE[row].message_key
          ] as Record<string, string>;
          expect(copy).toBeTruthy();
          expect(Object.values(copy).join(' ')).not.toMatch(NOT_CHARGED_CLAIM);
        }
      }
    }
  });

  it('każdy wiersz ma kopię label/body/next_step/cta w 4 locale (NFR-11)', () => {
    for (const row of PAYMENT_RETURN_ROWS) {
      const key = PAYMENT_RETURN_STATE_TABLE[row].message_key;
      for (const locale of Object.keys(messages) as Array<keyof typeof messages>) {
        const copy = (messages[locale].payment_status as Record<string, unknown>)[key] as
          | Record<string, string>
          | undefined;
        for (const field of ['label', 'body', 'next_step', 'cta']) {
          expect(copy?.[field], `${locale}.${key}.${field}`).toBeTruthy();
        }
      }
    }
  });
});
