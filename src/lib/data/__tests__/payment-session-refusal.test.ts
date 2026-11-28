import { FetchError } from '@medusajs/js-sdk';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/cache', () => ({
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
  unstable_cache: (fn: unknown) => fn
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, set: vi.fn() }),
  headers: async () => new Map()
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/data/cookies', () => ({
  getAuthHeaders: async () => ({}),
  getCacheTag: async () => 'carts',
  getCacheOptions: async () => ({}),
  setCompletedCartId: vi.fn()
}));
vi.mock('@/lib/sdk/locale-interceptor', () => ({ resolveStorefrontLocaleSlug: async () => 'pl' }));
const initiate = vi.hoisted(() => vi.fn());
const fetchQuery = vi.hoisted(() => vi.fn());
vi.mock('@/lib/config', () => ({
  fetchQuery,
  sdk: {
    client: {
      fetch: async () => ({ cart: { id: 'cart_return_fix', metadata: { purchase_locale: 'pl' } } })
    },
    store: { payment: { initiatePaymentSession: initiate } }
  }
}));
const { initiatePaymentSession, getPaymentChargeReadForCart } = await import('../cart');
const { PaymentReturnNotice } =
  await import('@/components/sections/PaymentReturnNotice/PaymentReturnNotice');
const { renderToStaticMarkup } = await import('react-dom/server');
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
const { paymentReinitRefusalMessageKey } = await import('@/lib/checkout/payment-return-state');
const cart = {
  id: 'cart_return_fix',
  currency_code: 'pln',
  items: [],
  payment_collection: { id: 'paycol_return_fix', payment_sessions: [] }
} as never;

describe('R-2/8: odmowa SDK przez server action', () => {
  it.each([
    'no_payment_intent',
    'psp_status_unavailable',
    'intent_processing',
    'intent_status_mixed'
  ])('R-3/4/5: odczyt API reason=%s dociera do renderu strony', async reason => {
    fetchQuery.mockResolvedValueOnce({ ok: true, data: { charge: 'unknown', reason } });
    const read = await getPaymentChargeReadForCart('cart_return_fix');
    const html = renderToStaticMarkup(
      await PaymentReturnNotice({
        locale: 'pl',
        cartHref: '/pl/cart',
        result: { state: 'pending_confirmation', reason: 'awaiting_psp' },
        lifecycle: 'never_started',
        ...read
      })
    );
    expect(read.chargeReason).toBe(reason);
    expect(html).toContain(
      reason === 'no_payment_intent' ? 'return_row_never_started.body' : 'return_charge.unknown'
    );
    if (reason !== 'no_payment_intent') expect(html).not.toContain('return_row_never_started.body');
  });
  it('FetchError 409 wraca jako serializowalna dyspozycja i lokalizowany klucz', async () => {
    initiate.mockRejectedValueOnce(
      new FetchError(
        'An existing payment is charged or in progress; complete it instead of paying again',
        'Conflict',
        409
      )
    );
    const result = await initiatePaymentSession(cart, { provider_id: 'pp_stripe_stripe' });
    const wire = JSON.parse(JSON.stringify(result));
    expect(wire).toEqual({ refusal: 'payment_intent_in_flight' });
    expect(paymentReinitRefusalMessageKey(wire.refusal)).toBe('return_reinit_refused.body');
  });
  it('FetchError 500 nie jest odmową 409', async () => {
    initiate.mockRejectedValueOnce(new FetchError('provider unavailable', 'Server Error', 500));
    await expect(
      initiatePaymentSession(cart, { provider_id: 'pp_stripe_stripe' })
    ).rejects.toThrow();
  });
});
