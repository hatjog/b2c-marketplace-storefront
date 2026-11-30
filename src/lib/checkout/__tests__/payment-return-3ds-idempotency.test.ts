/**
 * v1.17.0 Story 6.2 (AC2, DW-15-322) — idempotencja powrotu z 3DS na poziomie
 * resolvera: powtórny powrót z tym samym PaymentIntentem po domknięciu daje TEN
 * SAM stan terminalny i ten sam wiersz tabeli 6.1, bez ponownego domknięcia.
 */
import { describe, expect, it } from 'vitest';

import {
  decidePaymentReturnState,
  type PaymentReturnFacts,
  paymentReturnLifecycle,
  resolvePaymentReturnRow
} from '../payment-return-state';

const CART = { kind: 'cart', value: 'cart_01STORY62IDEMP' } as const;
const PARAMS = { payment_intent: 'pi_3STORY62IDEMP', redirect_status: 'succeeded', ambiguous: false };

function facts(overrides: Partial<PaymentReturnFacts>): PaymentReturnFacts {
  return {
    identifier: CART,
    params: PARAMS,
    ordersBeforeCompletion: [],
    bridgeReadState: 'empty',
    completionAttempted: false,
    ordersAfterCompletion: [],
    completionFailed: false,
    ...overrides
  } as PaymentReturnFacts;
}

function row(f: PaymentReturnFacts, charge: 'charged' | 'not_charged' | 'unknown' | null) {
  const state = decidePaymentReturnState(f);
  return { state, row: resolvePaymentReturnRow(state, charge, paymentReturnLifecycle(state, f.params)) };
}

describe('Story 6.2 AC2 — powtórny powrót z tym samym PI', () => {
  it('pierwsze domknięcie i każdy powtórny powrót (odczyt mostka) ⇒ ten sam stan terminalny i wiersz `success`', () => {
    const first = row(facts({ completionAttempted: true, ordersAfterCompletion: ['order_A'] }), 'charged');
    expect(first.state).toEqual({ state: 'confirmed', orderIds: ['order_A'], reentry: false });
    expect(first.row).toBe('success');

    for (let i = 0; i < 3; i += 1) {
      const reload = row(
        facts({ ordersBeforeCompletion: ['order_A'], bridgeReadState: 'complete' }),
        'charged'
      );
      expect(reload.state).toEqual({ state: 'confirmed', orderIds: ['order_A'], reentry: true });
      expect(reload.row).toBe(first.row);
    }
  });

  it('PI obciążony, a completion nie dał zamówienia ⇒ wiersz `charged_without_order` przy każdym powrocie (nigdy „zapłać ponownie”)', () => {
    const rows = [0, 1, 2].map(
      () => row(facts({ completionAttempted: true, ordersAfterCompletion: [] }), 'charged').row
    );
    expect(new Set(rows)).toEqual(new Set(['charged_without_order']));
  });

  it('kontrola: koszyk z zamówieniem nigdy nie wraca do stanu wymagającego domknięcia', () => {
    const reload = decidePaymentReturnState(
      facts({ ordersBeforeCompletion: ['order_A'], bridgeReadState: 'complete', params: { ...PARAMS, redirect_status: 'failed' } })
    );
    expect(reload.state).toBe('confirmed');
  });
});
