/**
 * v1.15.0 Story 3.6 review-fix (HIGH ×2) — DOWÓD Z WYKONANIA RENDERU.
 *
 * ── Czego brakowało ────────────────────────────────────────────────────────
 * AC2 kończy się zdaniem: „żaden mechanizm dodany w tej story nie jest
 * dowodzony OBECNOŚCIĄ — wyłącznie WYKONANIEM". Dowód AC2 opierał się jednak na
 * suicie, która `vi.mock('../cart')`, czyli podmieniała atrapą dokładnie ten
 * moduł, w którym leżał defekt, a kontrolą negatywną było
 * `ls: cannot access …` — literalnie dowód z NIEOBECNOŚCI pliku. Żaden test
 * w repo nie wykonywał `payment-status/page.tsx`.
 *
 * ── Co mierzy ta suita ─────────────────────────────────────────────────────
 * Wykonuje REALNĄ funkcję strony (async React Server Component) z REALNYM
 * `lib/data/cart.ts` i REALNYM `lib/data/cookies.ts` — nic z tego łańcucha nie
 * jest zamockowane. Zamockowane są WYŁĄCZNIE granice środowiska Next.js,
 * i to tak, żeby zachowywały się jak w prawdziwej fazie renderu:
 *
 *   • `revalidateTag` / `revalidatePath` RZUCAJĄ
 *     `Route ... used "X" during render which is unsupported`,
 *   • `cookies().set(...)` RZUCA
 *     `Cookies can only be modified in a Server Action or Route Handler`.
 *
 * To są dokładnie te wyjątki, którymi Next.js 15 rozbijał poprzednią wersję —
 * PO udanym `POST /store/carts/:id/complete`, więc zamówienia powstawały,
 * wyjątek połykał `catch` w `cart.ts`, a kupująca po pobranej płatności widziała
 * „czekamy na potwierdzenie z banku" i traciła dowód dostępu do zamówienia.
 *
 * ── Dlaczego to jest kontrola, która PĘKA ──────────────────────────────────
 * Test `kontrola negatywna` poniżej wykonuje ścieżkę SPRZED poprawki
 * (`completeOrderAfterStripePayment` wołane w warunkach renderu) i wymaga, żeby
 * ona rzuciła. Gdyby ograniczenia Next.js przestały tu obowiązywać, ta asercja
 * zapali się czerwono i cała ta suita straci podstawę — czyli test pilnuje też
 * własnego założenia.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Granice środowiska Next.js, uzbrojone jak w realnym renderze ────────────

class RenderPhaseViolation extends Error {}

const revalidateTag = vi.fn((tag: string) => {
  throw new RenderPhaseViolation(
    `Route /[locale]/order/[id]/payment-status used "revalidateTag ${tag}" during render which is unsupported.`
  );
});
const revalidatePath = vi.fn((p: string) => {
  throw new RenderPhaseViolation(
    `Route /[locale]/order/[id]/payment-status used "revalidatePath ${p}" during render which is unsupported.`
  );
});

vi.mock('next/cache', () => ({
  revalidateTag: (tag: string) => revalidateTag(tag),
  revalidatePath: (p: string) => revalidatePath(p),
  unstable_cache: (fn: unknown) => fn
}));

const cookieStore = new Map<string, string>();
const cookieSet = vi.fn(() => {
  throw new RenderPhaseViolation(
    'Cookies can only be modified in a Server Action or Route Handler.'
  );
});

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore.has(name) ? { name, value: cookieStore.get(name) } : undefined,
    set: (...args: unknown[]) => cookieSet(...(args as [])),
    delete: () => cookieSet()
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
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  }
}));

vi.mock('next-intl/server', () => ({
  setRequestLocale: () => undefined,
  getTranslations: async () => (key: string) => key
}));

vi.mock('@/lib/sdk/locale-interceptor', () => ({
  resolveStorefrontLocale: async () => 'pl'
}));

// Strona importuje barrel `@/components/atoms`, który ciągnie `next/image`
// i `next/link` — te moduły nie rozwiązują się poza bundlerem Next.js.
// To są atrapy ŚRODOWISKA, nie mierzonego mechanizmu.
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/link', () => ({ default: () => null }));

// Te komponenty nie są przedmiotem tej suity. Atrapy zatrzymują import
// szerokiego barrel-a UI (który w worktree bez lokalnego `node_modules` nie
// rozwiąże wszystkich zależności), pozostawiając rzeczywistą stronę oraz
// rzeczywiste `resolvePaymentReturn`/`cart.ts` w wykonywanym łańcuchu.
vi.mock('@/components/atoms', () => ({
  StorefrontI18nLongContentProbe: () => null,
  StorefrontRouteStateSignal: () => null
}));
vi.mock('@/components/sections/PaymentReturnNotice/PaymentReturnAutoRefresh', () => ({
  PaymentReturnAutoRefresh: () => null
}));
vi.mock('@/components/sections/PaymentReturnNotice/PaymentReturnNotice', () => ({
  PaymentReturnNotice: () => null
}));
vi.mock('@/components/sections/PaymentStatusV180/PaymentStatusV180', () => ({
  PaymentStatusV180: () => null
}));

// ── Jedyna zamockowana granica SIECIOWA (backend Medusy nie żyje w teście) ──

const fetchQuery = vi.fn();
vi.mock('@/lib/config', () => ({
  fetchQuery: (...args: unknown[]) => fetchQuery(...args),
  sdk: { store: { cart: { update: vi.fn() } } }
}));

const CART = 'cart_01STORY36RENDER';
const ORDER_A = 'order_01STORY36SELLERA';
const ORDER_B = 'order_01STORY36SELLERB';
const originalOutcomeSecret = process.env.GP_VOUCHER_CLAIM_HMAC_SECRET;

const PaymentStatusPage = (await import('../page')).default;
const { completeOrderAfterStripePayment } = await import('@/lib/data/cart');

function pageProps(searchParams: Record<string, string>) {
  return {
    params: Promise.resolve({ id: CART, locale: 'pl' }),
    searchParams: Promise.resolve(searchParams)
  };
}

/** Mostek odpowiada `orders` albo 404 — kształt realnej trasy mostkowej. */
function bridgeReturns(orderIds: string[]) {
  fetchQuery.mockImplementation(async (path: string) => {
    if (path.includes('/completed-order')) {
      return orderIds.length > 0
        ? {
            ok: true,
            data: {
              orders: orderIds.map(id => ({ order_id: id, order_group_id: null })),
              order_count: orderIds.length,
              order_id: orderIds[orderIds.length - 1]
            }
          }
        : { ok: false, status: 404 };
    }
    throw new Error(`nieoczekiwane żądanie w renderze: ${path}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  cookieStore.clear();
  // Ten plik wykonuje realne odczyty markerów outcome. Ustawiamy lokalny
  // sekret przed każdym przypadkiem, aby dowód RSC nie zależał od kolejności
  // innych plików Vitest ani od konfiguracji powłoki uruchamiającej test.
  process.env.GP_VOUCHER_CLAIM_HMAC_SECRET = 'payment-status-render-test-secret-32-bytes';
  // Strona statusu jest odczytem chronionym tym samym dowodem koszyka co
  // Route Handler. Bez tego cookie prawidłowo odmawia już przed odczytem
  // mostka, więc scenariusze renderu nie docierałyby do badanej granicy.
  cookieStore.set('_medusa_cart_id', CART);
  bridgeReturns([]);
});

afterEach(() => {
  if (originalOutcomeSecret === undefined) {
    delete process.env.GP_VOUCHER_CLAIM_HMAC_SECRET;
  } else {
    process.env.GP_VOUCHER_CLAIM_HMAC_SECRET = originalOutcomeSecret;
  }
});

describe('AC2 — render strony powrotu NIE mutuje (wykonanie, nie obecność)', () => {
  it('powrót wymagający domknięcia → PRZEKIEROWANIE na Route Handler, zero mutacji w renderze', async () => {
    const err = await PaymentStatusPage(
      pageProps({ redirect_status: 'succeeded', payment_intent: 'pi_3STORY36' })
    ).then(
      () => null,
      (e: unknown) => e
    );

    expect(err).toBeInstanceOf(RedirectSignal);
    expect((err as RedirectSignal).target).toContain('/api/v1/checkout/payment-return');
    expect((err as RedirectSignal).target).toContain(`cart_id=${CART}`);

    // To jest sedno findingu HIGH: w fazie renderu nie padło ANI JEDNO
    // wywołanie, którego Next.js zabrania.
    expect(revalidateTag).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(cookieSet).not.toHaveBeenCalled();
    // I nie poszło żadne `POST /complete` — render niczego nie domknął.
    expect(
      fetchQuery.mock.calls.filter(([, init]) => (init as { method?: string })?.method === 'POST')
    ).toHaveLength(0);
  });

  it('koszyk JUŻ domknięty → render kończy się BEZ przekierowania i bez mutacji', async () => {
    bridgeReturns([ORDER_A, ORDER_B]);

    const element = await PaymentStatusPage(pageProps({ redirect_status: 'succeeded' }));

    expect(element).toBeTruthy();
    expect(revalidateTag).not.toHaveBeenCalled();
    expect(cookieSet).not.toHaveBeenCalled();
  });

  it('klientowy `gp_return=done` nie blokuje pierwszego domknięcia', async () => {
    const err = await PaymentStatusPage(
      pageProps({ redirect_status: 'succeeded', payment_intent: 'pi_3STORY36', gp_return: 'done' })
    ).then(
      () => null,
      (e: unknown) => e
    );

    expect(err).toBeInstanceOf(RedirectSignal);
    expect((err as RedirectSignal).target).toContain('/api/v1/checkout/payment-return');
    expect(cookieSet).not.toHaveBeenCalled();
  });

  it('porzucone uwierzytelnienie i odświeżenie są ROZRÓŻNIALNE (NFR-2)', async () => {
    const abandoned = await PaymentStatusPage(pageProps({ redirect_status: 'failed' }));

    bridgeReturns([ORDER_A]);
    const refreshed = await PaymentStatusPage(pageProps({ redirect_status: 'succeeded' }));

    expect(JSON.stringify(abandoned)).not.toEqual(JSON.stringify(refreshed));
  });
});

describe('kontrola negatywna — DLACZEGO domknięcie nie może zostać w renderze', () => {
  it('`completeOrderAfterStripePayment` wykonane w warunkach renderu ZWRACA PORAŻKĘ po udanym /complete', async () => {
    // Dokładne odtworzenie stanu sprzed poprawki: mostek nic nie zna,
    // `POST /complete` się UDAJE (zamówienia powstają), a potem leci
    // `revalidateTag` — zabroniony w renderze.
    fetchQuery.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'POST' && path.includes('/complete')) {
        return { ok: true, data: { type: 'order', order: { id: ORDER_A } } };
      }
      return { ok: false, status: 404 };
    });

    const out = await completeOrderAfterStripePayment(CART);

    // Zamówienia POWSTAŁY, a wywołujący dostaje `completion_failed`. Dokładnie
    // ten rozjazd zobaczyła kupująca jako „czekamy na potwierdzenie z banku"
    // po pobranej płatności.
    expect(revalidateTag).toHaveBeenCalled();
    expect(out).toMatchObject({ ok: false, error: { code: 'completion_failed' } });
    // I dowód dostępu (`_gp_completed_cart`) nigdy nie powstał — stąd 401 na
    // odpytywaniu statusu po odświeżeniu.
    expect(cookieSet).not.toHaveBeenCalled();
  });
});

// ── Story 8.3 (AC1, ADR-233): komunikat „czy pobrano" z backendu, nie z URL ──

function findNoticeProps(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findNoticeProps(child);
      if (found) return found;
    }
    return null;
  }
  const el = node as { props?: Record<string, unknown> };
  if (el.props && 'result' in el.props && 'cartHref' in el.props) return el.props;
  return findNoticeProps(el.props?.children);
}

/** Mostek pusty (404) + odpowiedź `GET /store/carts/:id/payment-charge`. */
function chargeReturns(answer: { ok: true; data: unknown } | { ok: false; status: number } | Error) {
  fetchQuery.mockImplementation(async (path: string) => {
    if (path.includes('/completed-order')) return { ok: false, status: 404 };
    if (path.includes('/payment-charge')) {
      if (answer instanceof Error) throw answer;
      return answer;
    }
    throw new Error(`nieoczekiwane żądanie w renderze: ${path}`);
  });
}

describe('Story 8.3 AC1 — komunikat o pobraniu wynika z odczytu PSP po stronie backendu', () => {
  it.each([
    ['charged', 'pobrano'],
    ['not_charged', 'nie pobrano']
  ] as const)(
    'backend mówi %s przy redirect_status=failed ⇒ komunikat „%s" (URL nie decyduje)',
    async (charge, _message) => {
      chargeReturns({ ok: true, data: { charge, reason: 'x' } });
      const element = await PaymentStatusPage(pageProps({ redirect_status: 'failed' }));
      const props = findNoticeProps(element);
      expect(props?.charge).toBe(charge);
      expect(fetchQuery.mock.calls.some(([p]) => String(p).includes(`/store/carts/${CART}/payment-charge`))).toBe(true);
    }
  );

  it('ten sam redirect_status, różne odpowiedzi backendu ⇒ różne komunikaty (źródłem jest backend)', async () => {
    chargeReturns({ ok: true, data: { charge: 'charged' } });
    const a = findNoticeProps(await PaymentStatusPage(pageProps({ redirect_status: 'failed' })));
    chargeReturns({ ok: true, data: { charge: 'not_charged' } });
    const b = findNoticeProps(await PaymentStatusPage(pageProps({ redirect_status: 'failed' })));
    expect(a?.charge).toBe('charged');
    expect(b?.charge).toBe('not_charged');
  });

  it.each([
    ['HTTP 503', { ok: false as const, status: 503 }],
    ['transport', new Error('ECONNRESET')],
    ['kształt spoza słownika', { ok: true as const, data: { charge: 'maybe' } }]
  ])('awaria odczytu (%s) ⇒ „nie wiadomo jeszcze", nigdy „nie pobrano"', async (_label, answer) => {
    chargeReturns(answer as never);
    const props = findNoticeProps(await PaymentStatusPage(pageProps({ redirect_status: 'failed' })));
    expect(props?.charge).toBe('unknown');
  });

  it('bez dowodu własności koszyka fakt o płatności NIE jest czytany ani ujawniany', async () => {
    cookieStore.clear();
    chargeReturns({ ok: true, data: { charge: 'charged' } });
    const props = findNoticeProps(await PaymentStatusPage(pageProps({ redirect_status: 'failed' })));
    expect(props?.charge ?? null).toBeNull();
    expect(fetchQuery.mock.calls.some(([p]) => String(p).includes('/payment-charge'))).toBe(false);
  });
});

// ── Story 8.3 fix R-1 (AC1): cykl życia jest w RENDERZE, liczony z resolvera ──

describe('Story 8.3 AC1 — render niesie cykl życia powrotu (data-return-lifecycle)', () => {
  it('porzucony challenge ⇒ main i notice niosą `interrupted`', async () => {
    chargeReturns({ ok: true, data: { charge: 'not_charged' } });
    const element = (await PaymentStatusPage(pageProps({ redirect_status: 'failed', payment_intent: 'pi_3STORY83' }))) as {
      props: Record<string, unknown>;
    };
    expect(element.props['data-return-lifecycle']).toBe('interrupted');
    expect(findNoticeProps(element)?.lifecycle).toBe('interrupted');
  });

  it('odświeżenie domkniętego koszyka ⇒ `success` (kontrola dodatnia)', async () => {
    bridgeReturns([ORDER_A]);
    const element = (await PaymentStatusPage(pageProps({ redirect_status: 'succeeded' }))) as {
      props: Record<string, unknown>;
    };
    expect(element.props['data-return-lifecycle']).toBe('success');
  });

  it('wejście bez śladu płatności ⇒ `never_started`, nie `interrupted`', async () => {
    chargeReturns({ ok: true, data: { charge: 'not_charged' } });
    const element = (await PaymentStatusPage(pageProps({}))) as { props: Record<string, unknown> };
    expect(element.props['data-return-lifecycle']).toBe('never_started');
  });
});

// ── v1.17.0 Story 6.2 (AC1/AC2/AC3): wiersz tabeli 6.1 na powierzchni renderu ──

describe('Story 6.2 — render niesie wiersz zamkniętej tabeli 6.1 (data-return-row)', () => {
  it('AC1/AC2: domknięty koszyk (pierwszy powrót po domknięciu i każde odświeżenie) ⇒ wiersz `success`', async () => {
    bridgeReturns([ORDER_A, ORDER_B]);
    const params = { redirect_status: 'succeeded', payment_intent: 'pi_3STORY62', gp_return: 'done' };
    const first = (await PaymentStatusPage(pageProps(params))) as { props: Record<string, unknown> };
    const reload = (await PaymentStatusPage(pageProps(params))) as { props: Record<string, unknown> };
    expect(first.props['data-return-row']).toBe('success');
    expect(reload.props['data-return-row']).toBe('success');
    // Odświeżenie jest ODCZYTEM: żadnego POST w renderze.
    expect(
      fetchQuery.mock.calls.some(([, init]) => (init as { method?: string } | undefined)?.method === 'POST')
    ).toBe(false);
  });

  it('AC3: porzucony challenge (PI `requires_action`, powrót bez `redirect_status`) ⇒ wiersz `unfinished`', async () => {
    chargeReturns({ ok: true, data: { charge: 'not_charged', reason: 'all_intents_not_charged' } });
    const element = (await PaymentStatusPage(pageProps({ payment_intent: 'pi_3STORY62' }))) as {
      props: Record<string, unknown>;
    };
    expect(element.props['data-return-row']).toBe('unfinished');
    expect(findNoticeProps(element)?.lifecycle).toBe('interrupted');
  });

  it('kontrola: odrzucony 3DS (`redirect_status=failed`, nie pobrano) ⇒ wiersz `not_charged`, nie `unfinished`', async () => {
    chargeReturns({ ok: true, data: { charge: 'not_charged', reason: 'all_intents_not_charged' } });
    const element = (await PaymentStatusPage(
      pageProps({ redirect_status: 'failed', payment_intent: 'pi_3STORY62' })
    )) as { props: Record<string, unknown> };
    expect(element.props['data-return-row']).toBe('not_charged');
  });
});
