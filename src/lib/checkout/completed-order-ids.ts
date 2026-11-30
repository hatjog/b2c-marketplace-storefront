/**
 * v1.15.0 Story 3.6 (FR-7, AD-16) — czysta warstwa OGNIWA 3 kontraktu powrotu 3DS.
 *
 * Do v1.15.0 rezolucja mieszkała w `lib/data/cart.ts` jako
 * `resolveCompletedOrderId(res: any): string | null` i czytała indeks `[0]`
 * z trzech różnych kształtów odpowiedzi. Zakup u dwóch sprzedawców produkuje
 * JEDNO zamówienie NA SPRZEDAWCĘ, więc `[0]` cicho gubił drugie: kupująca
 * wracała z 3DS na potwierdzenie jednej z dwóch kupionych rzeczy.
 *
 * AD-16 zakazuje redukcji zbioru do jednego elementu przez indeks, `.first()`
 * ani sortowanie. Ten moduł jest CZYSTY (bez `'use server'`, bez sieci), żeby
 * kardynalność dało się zmierzyć wykonaniem, a nie tylko przeczytać w kodzie.
 */

/** Kształt wiersza kolekcji z endpointu mostkowego `GET /store/carts/:id/completed-order`. */
export type BridgeOrderEntry = {
  order_id?: unknown;
  order_group_id?: unknown;
  /** v1.16.0 Story 8.6: stan terminalny TEGO zamówienia wg backendu. */
  terminal?: unknown;
  /** v1.17.0 Story 6.3 (DW-15-344 p.1): numer widoczny dla kupującej. */
  display_id?: unknown;
};

/**
 * v1.17.0 Story 6.3 (DW-15-344 p.1): otwarte zamówienie RAZEM z numerem
 * `display_id` (ten sam co `/user/orders` i maile). `displayId === null` =
 * mostek nie podał numeru — powierzchnia mówi „numer niedostępny", nigdy ULID.
 */
export type OpenOrderRef = { orderId: string; displayId: number | null };

export function readDisplayId(value: unknown): number | null {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

export type BridgePurchaseState = 'complete' | 'empty' | 'incomplete' | 'malformed';

export type BridgePurchase = {
  orderIds: string[];
  expectedOrderCount: number | null;
  /**
   * v1.16.0 Story 8.6 (AC2): ZBIÓR oczekiwany order-setu z mostka
   * (`expected_order_ids`). `null` = backend sprzed 8.6 go nie podał.
   */
  expectedOrderIds?: string[] | null;
  /** v1.16.0 Story 8.6 (AC1): zamówienia, które NIE osiągnęły stanu terminalnego albo brakują. */
  openOrderIds?: string[];
  /** v1.17.0 Story 6.3: otwarte zamówienia z numerem `display_id` (kolejność jak `openOrderIds`). */
  openOrders?: OpenOrderRef[];
  state: BridgePurchaseState;
};

function readIdList(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  if (!value.every((id): id is string => typeof id === 'string' && id.length > 0)) {
    return null;
  }
  return Array.from(new Set(value));
}

/** Równość ZBIORÓW identyfikatorów — nie liczników (AC2). */
export function sameIdSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every(id => right.has(id));
}

/** Wyciąga identyfikatory z tablicy obiektów `{ id }`, odrzucając śmieci. */
export function collectOrderIds(orders: unknown): string[] {
  if (!Array.isArray(orders)) {
    return [];
  }
  return orders
    .map(entry => (entry as { id?: unknown } | null)?.id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
}

/**
 * Kardynalność z odpowiedzi workflow domknięcia koszyka (ogniwo 1).
 *
 * Kształty są trzy, bo trzy warianty realnie krążą w tym repo:
 * `order_group.orders` (Mercur), `order_set.orders` (Mercur multi-seller) oraz
 * pojedyncze `order` (Medusa `StoreCompleteCartResponse` — koszyk
 * jednosprzedawcowy). Wariant pojedynczy jest czytany DOPIERO wtedy, gdy żadna
 * kolekcja nie przyszła — inaczej koszyk dwusprzedawcowy zwracałby trzeci,
 * zduplikowany identyfikator.
 */
export function resolveCompletedOrderIds(res: unknown): string[] {
  const shape = res as any;

  const fromCollections = [
    ...collectOrderIds(shape?.data?.order_group?.orders),
    ...collectOrderIds(shape?.order_group?.orders),
    ...collectOrderIds(shape?.data?.order_set?.orders),
    ...collectOrderIds(shape?.data?.order_set?.order_group?.orders)
  ];

  if (fromCollections.length > 0) {
    return Array.from(new Set(fromCollections));
  }

  const single = shape?.data?.order?.id ?? shape?.order?.id;
  return typeof single === 'string' && single.length > 0 ? [single] : [];
}

/**
 * Kardynalność z odpowiedzi endpointu mostkowego (ogniwo 2).
 *
 * Kompatybilność wstecz jest tu świadoma: backend sprzed v1.15.0 odpowiada
 * samym skalarem `order_id`. Storefront i backend są OSOBNYMI submodułami i
 * mogą być wdrożone w różnej kolejności, więc skalar jest czytany jako
 * kolekcja jednoelementowa — nie jako brak wyniku.
 */
export function resolveBridgeOrderIds(data: unknown): string[] {
  return resolveBridgePurchase(data).orderIds;
}

/**
 * v1.15.0 Story 3.7 (AC2, AD-16) — kolekcja RAZEM z licznością kontraktu.
 *
 * Mostek odpowiada `{ orders: [...], order_count: N, ... }`
 * (`GP/backend/packages/api/src/api/store/carts/[id]/completed-order/route.ts`).
 * Do tej story storefront czytał z tej odpowiedzi WYŁĄCZNIE `orders` i wyrzucał
 * `order_count` — czyli jedyne pole, którym powierzchnia mogłaby sprawdzić, czy
 * pokazuje cały zakup, czy tylko tyle, ile udało jej się pobrać.
 *
 * `expectedOrderCount === null` znaczy „kontrakt nie podał liczności" (np.
 * backend sprzed v1.15.0, który odpowiadał samym skalarem `order_id`). To jest
 * osobny stan, a NIE zgodność — powierzchnia ma go nazwać, nie przemilczeć.
 */
export function resolveBridgePurchase(data: unknown): BridgePurchase {
  const shape = data as
    | { orders?: unknown; order_id?: unknown; order_count?: unknown }
    | null
    | undefined;

  if (!shape || typeof shape !== 'object') {
    return { orderIds: [], expectedOrderCount: null, state: 'malformed' };
  }

  const rawCount = shape.order_count;
  const expectedOrderCount =
    typeof rawCount === 'number' && Number.isInteger(rawCount) && rawCount > 0 ? rawCount : null;

  if (Object.hasOwn(shape, 'orders')) {
    if (!Array.isArray(shape.orders)) {
      return { orderIds: [], expectedOrderCount, state: 'malformed' };
    }

    const entries = shape.orders as BridgeOrderEntry[];
    const collection = entries.map(entry => entry?.order_id);
    const validEntries = collection.every(
      (id): id is string => typeof id === 'string' && id.length > 0
    );
    const orderIds = validEntries ? Array.from(new Set(collection)) : [];

    if (!validEntries || orderIds.length !== entries.length) {
      return { orderIds, expectedOrderCount, state: 'incomplete' };
    }

    // v1.16.0 Story 8.6 (AC1, AC2): gdy mostek niesie ZBIÓR oczekiwany, to on
    // rozstrzyga — `complete` wyłącznie przy równości zbiorów identyfikatorów
    // i stanie terminalnym KAŻDEGO zamówienia. Zgodna liczba przy różnym
    // zbiorze to `incomplete`, a otwarte zamówienia są nazwane.
    if (Object.hasOwn(shape, 'expected_order_ids')) {
      const expectedOrderIds = readIdList(
        (shape as { expected_order_ids?: unknown }).expected_order_ids
      );
      if (expectedOrderIds === null) {
        return { orderIds, expectedOrderCount, expectedOrderIds: null, state: 'malformed' };
      }
      const received = new Set(orderIds);
      const notTerminal = entries
        .filter(entry => entry?.terminal !== true)
        .map(entry => entry.order_id as string);
      const openOrderIds = Array.from(
        new Set([...expectedOrderIds.filter(id => !received.has(id)), ...notTerminal])
      );
      const state: BridgePurchaseState =
        orderIds.length > 0 && sameIdSet(orderIds, expectedOrderIds) && openOrderIds.length === 0
          ? 'complete'
          : 'incomplete';
      // Story 6.3: numer widoczny — z wiersza `orders[]` albo z `open_orders[]`
      // mostka (zamówienie brakujące w koszyku nie ma wiersza w `orders`).
      const displayIds = new Map<string, number | null>();
      const rawOpen = (shape as { open_orders?: unknown }).open_orders;
      if (Array.isArray(rawOpen)) {
        for (const entry of rawOpen as Array<{ order_id?: unknown; display_id?: unknown }>) {
          if (typeof entry?.order_id === 'string') {
            displayIds.set(entry.order_id, readDisplayId(entry.display_id));
          }
        }
      }
      for (const entry of entries) {
        const known = readDisplayId(entry?.display_id);
        if (typeof entry?.order_id === 'string' && known !== null) {
          displayIds.set(entry.order_id, known);
        }
      }
      const openOrders = openOrderIds.map(orderId => ({
        orderId,
        displayId: displayIds.get(orderId) ?? null
      }));
      return { orderIds, expectedOrderCount, expectedOrderIds, openOrderIds, openOrders, state };
    }

    // Backend sprzed 8.6 (osobny submoduł, wdrożenie w innej kolejności):
    // jedyną licznością kontraktu jest `order_count` — reguła zastana.
    if (
      orderIds.length === 0 ||
      expectedOrderCount === null ||
      orderIds.length !== expectedOrderCount
    ) {
      return { orderIds, expectedOrderCount, state: 'incomplete' };
    }
    return { orderIds, expectedOrderCount, state: 'complete' };
  }

  const legacyScalar = shape.order_id;
  const orderIds =
    typeof legacyScalar === 'string' && legacyScalar.length > 0 ? [legacyScalar] : [];
  if (orderIds.length === 0) {
    return { orderIds, expectedOrderCount, state: 'malformed' };
  }
  if (expectedOrderCount !== null && expectedOrderCount !== 1) {
    return { orderIds, expectedOrderCount, state: 'incomplete' };
  }
  return { orderIds, expectedOrderCount, state: 'complete' };
}
