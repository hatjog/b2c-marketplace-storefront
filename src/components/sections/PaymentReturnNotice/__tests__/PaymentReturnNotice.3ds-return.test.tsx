/**
 * v1.17.0 Story 6.2 (FR-16 T1, AD-67, DW-15-011/322) — powrót top-level z 3DS
 * jako ŁAŃCUCH: strona powrotu → Route Handler domknięcia → strona powrotu →
 * wiersz zamkniętej tabeli 6.1 na powierzchni `PaymentReturnNotice`.
 *
 * Realne są: `app/api/v1/checkout/payment-return/route.ts`, `lib/data/
 * payment-return.ts`, `lib/data/cart.ts`, `lib/data/cookies.ts`, resolver
 * `lib/checkout/payment-return-state.ts` i komponent `PaymentReturnNotice`.
 * Zamockowane są wyłącznie granice: sieć do backendu (`fetchQuery`,
 * `sdk.client.fetch`) i środowisko Next.js (cookies, redirect, cache, i18n).
 *
 *  - AC1: powrót z `payment_intent` + `redirect_status=succeeded` woła
 *    `POST /store/carts/:id/complete` dokładnie raz; strona po powrocie daje
 *    `confirmed` i wiersz `success`.
 *  - AC2: odświeżenie (ten sam URL powrotu) nie woła drugiego completion,
 *    stan terminalny i zbiór zamówień są te same.
 *  - AC3: porzucony challenge (PI `requires_action` — backend: `not_charged`,
 *    powrót bez `redirect_status=succeeded`) daje wiersz `unfinished` z krokiem
 *    „dokończ albo ponów bez drugiego obciążenia” w 4 locale.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

vi.mock('@/i18n/routing', () => ({
  DEFAULT_LOCALE: 'pl',
  SUPPORTED_LOCALES: ['pl', 'en', 'ua', 'de']
}));

vi.mock('next/cache', () => ({
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
  unstable_cache: (fn: unknown) => fn
}));

const cookieStore = new Map<string, string>();
process.env.GP_VOUCHER_CLAIM_HMAC_SECRET = 'payment-return-6-2-test-secret-32-bytes!';

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore.has(name) ? { name, value: cookieStore.get(name) } : undefined,
    set: (name: string, value: string) => cookieStore.set(name, value),
    delete: (name: string) => cookieStore.delete(name)
  }),
  headers: async () => new Map()
}));

class RedirectSignal extends Error {
  constructor(public readonly target: string) {
    super(`NEXT_REDIRECT:${target}`);
  }
}

vi.mock('next/navigation', () => ({
  redirect: (target: string) => {
    throw new RedirectSignal(target);
  }
}));

const fetchQuery = vi.fn();
const retrieveCart = vi.fn();
vi.mock('@/lib/config', () => ({
  fetchQuery: (...args: unknown[]) => fetchQuery(...args),
  sdk: {
    client: { fetch: (...args: unknown[]) => retrieveCart(...args) },
    store: { cart: { update: vi.fn() } }
  }
}));

const { GET } = await import('@/app/api/v1/checkout/payment-return/route');
const { resolvePaymentReturn } = await import('@/lib/data/payment-return');
const { resolvePaymentReturnRow, PAYMENT_RETURN_STATE_TABLE } = await import(
  '@/lib/checkout/payment-return-state'
);
const { PaymentReturnNotice } = await import('../PaymentReturnNotice');

const CART = 'cart_01STORY62RETURN';
const PI = 'pi_3STORY62RETURN';
const ORDER = 'order_01STORY62ORDER';

function postCompleteCalls() {
  return fetchQuery.mock.calls.filter(
    ([path, init]) =>
      (init as { method?: string } | undefined)?.method === 'POST' && String(path).includes('/complete')
  );
}

/** Backend: mostek pusty do pierwszego POST /complete, potem jedno zamówienie. */
function backendCompletes() {
  fetchQuery.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (init?.method === 'POST' && path.includes('/complete')) {
      return { ok: true, data: { type: 'order', order: { id: ORDER } } };
    }
    if (path.includes('/completed-order')) {
      return postCompleteCalls().length > 0
        ? { ok: true, data: { orders: [{ order_id: ORDER, order_group_id: null }], order_count: 1 } }
        : { ok: false, status: 404 };
    }
    if (path.includes('/payment-charge')) {
      return { ok: true, data: { charge: 'charged', reason: 'all_intents_charged' } };
    }
    return { ok: false, status: 404 };
  });
}

/** Porzucony challenge: PI `requires_action` ⇒ backendowy fakt `not_charged`. */
function backendAbandoned() {
  fetchQuery.mockImplementation(async (path: string) => {
    if (path.includes('/completed-order')) return { ok: false, status: 404 };
    if (path.includes('/payment-charge')) {
      return { ok: true, data: { charge: 'not_charged', reason: 'all_intents_not_charged' } };
    }
    return { ok: false, status: 404 };
  });
}

async function callHandler(params: Record<string, string>): Promise<string> {
  const url = new URL('https://shop.test/api/v1/checkout/payment-return');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  try {
    await GET({ nextUrl: url } as never);
  } catch (e) {
    if (e instanceof RedirectSignal) return e.target;
    throw e;
  }
  throw new Error('Route Handler nie przekierował');
}

function searchOf(target: string): Record<string, string> {
  return Object.fromEntries(new URL(target, 'https://shop.test').searchParams.entries());
}

beforeEach(() => {
  vi.clearAllMocks();
  cookieStore.clear();
  cookieStore.set('_medusa_cart_id', CART);
  retrieveCart.mockResolvedValue({
    cart: {
      payment_collection: {
        payment_sessions: [{ provider_id: 'pp_stripe_stripe', data: { client_secret: `${PI}_secret_x` } }]
      }
    }
  });
});

describe('Story 6.2 AC1 — powrót top-level z 3DS domyka koszyk', () => {
  it('strona powrotu → Route Handler: jeden POST /complete, potem `confirmed` i wiersz `success`', async () => {
    backendCompletes();
    const stripeReturn = { redirect_status: 'succeeded', payment_intent: PI };

    // 1. Wejście ze Stripe'a: strona (czysty odczyt) kieruje na domknięcie.
    const first = await resolvePaymentReturn(CART, stripeReturn, 'pl');
    expect(first.completionRedirect).toContain('/api/v1/checkout/payment-return');
    expect(postCompleteCalls()).toHaveLength(0);

    // 2. Route Handler wykonuje domknięcie.
    const completionUrl = new URL(first.completionRedirect!, 'https://shop.test');
    const back = await callHandler(Object.fromEntries(completionUrl.searchParams.entries()));
    expect(postCompleteCalls()).toHaveLength(1);
    expect(String(postCompleteCalls()[0][0])).toContain(`/store/carts/${CART}/complete`);

    // 3. Powrót na stronę: stan terminalny i wiersz tabeli 6.1.
    const after = await resolvePaymentReturn(CART, searchOf(back), 'pl');
    expect(after.completionRedirect).toBeNull();
    expect(after.result).toMatchObject({ state: 'confirmed', orderIds: [ORDER] });
    expect(resolvePaymentReturnRow(after.result, after.charge, after.lifecycle, after.chargeReason)).toBe(
      'success'
    );
  });
});

describe('Story 6.2 AC2 — odświeżenie strony powrotu', () => {
  it('ten sam URL powrotu po domknięciu: zero drugiego POST /complete, ten sam stan i zbiór zamówień', async () => {
    backendCompletes();
    const first = await resolvePaymentReturn(CART, { redirect_status: 'succeeded', payment_intent: PI }, 'pl');
    const back = await callHandler(
      Object.fromEntries(new URL(first.completionRedirect!, 'https://shop.test').searchParams.entries())
    );
    const states = [];
    for (let i = 0; i < 3; i += 1) {
      states.push(await resolvePaymentReturn(CART, searchOf(back), 'pl'));
    }
    // Wejście wprost na Route Handler (np. przycisk „wstecz”) też nie domyka drugi raz.
    await callHandler(Object.fromEntries(new URL(first.completionRedirect!, 'https://shop.test').searchParams.entries()));
    expect(postCompleteCalls()).toHaveLength(1);
    for (const s of states) {
      expect(s.completionRedirect).toBeNull();
      expect(s.result).toMatchObject({ state: 'confirmed', orderIds: [ORDER] });
      expect(resolvePaymentReturnRow(s.result, s.charge, s.lifecycle, s.chargeReason)).toBe('success');
    }
  });
});

describe('Story 6.2 AC3 — porzucony challenge pokazuje wiersz „niedokończona”', () => {
  it.each(LOCALES)('locale %s: wiersz `unfinished` z krokiem „dokończ albo ponów bez drugiego obciążenia”', async locale => {
    backendAbandoned();
    // Powrót bez `redirect_status=succeeded` — challenge porzucony, PI `requires_action`.
    const resolution = await resolvePaymentReturn(CART, { payment_intent: PI }, locale);
    expect(resolution.completionRedirect).toBeNull();
    expect(resolution.result.state).not.toBe('confirmed');
    expect(resolution.charge).toBe('not_charged');
    if (resolution.result.state === 'confirmed') throw new Error('unreachable');

    const html = renderToStaticMarkup(
      await PaymentReturnNotice({
        locale,
        result: resolution.result,
        cartHref: `/${locale}/cart`,
        charge: resolution.charge,
        chargeReason: resolution.chargeReason,
        lifecycle: resolution.lifecycle,
        buyerMail: resolution.buyerMail
      })
    );

    expect(html).toContain('data-return-row="unfinished"');
    expect(html).toContain('data-next-step="finish_or_retry_without_second_charge"');
    expect(PAYMENT_RETURN_STATE_TABLE.unfinished.next_step).toBe('finish_or_retry_without_second_charge');
    const step = lookup(locale, 'return_row_unfinished.next_step');
    expect(step.length).toBeGreaterThan(0);
    expect(html).toContain(step);
    // Porzucenie nie może udawać obciążenia ani sukcesu.
    expect(html).not.toContain(lookup(locale, 'return_row_charged_without_order.body'));
    expect(html).not.toContain(lookup(locale, 'return_row_success.body'));
    expect(postCompleteCalls()).toHaveLength(0);
  });

  it('krok „niedokończona” ma osobną treść w każdym z 4 locale (NFR-11)', () => {
    const steps = LOCALES.map(l => lookup(l, 'return_row_unfinished.next_step'));
    expect(steps.every(s => s.length > 0)).toBe(true);
    expect(new Set(steps).size).toBe(LOCALES.length);
  });
});
