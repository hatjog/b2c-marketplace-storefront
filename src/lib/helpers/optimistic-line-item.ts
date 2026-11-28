/**
 * Tożsamość optymistycznej pozycji koszyka.
 *
 * `CartProvider.handleAddToCart` wstawia pozycję do `cart.items` zanim API zwróci
 * prawdziwy line item. Bez własnego `id` taka pozycja renderowała się jako
 * `<li key={undefined}>` w MiniCartDrawer i CartItemsProducts (ostrzeżenie React
 * o kluczach), a okno przed `refreshCart()` jest na mobile na tyle długie, że
 * użytkownik zdąży ją zobaczyć.
 *
 * Id musi być DETERMINISTYCZNE (bez Math.random / Date.now / randomUUID), żeby
 * tożsamość pozycji nie zmieniała się między renderami. Prefiks celowo nie
 * zawiera dwukropka ani innych znaków wymagających escapowania w selektorach
 * CSS — id trafia do `data-testid="mini-cart-item-<id>"`.
 */

export const OPTIMISTIC_LINE_ITEM_ID_PREFIX = 'optimistic-';

export function buildOptimisticLineItemId(variantId: string): string {
  // Pusty variantId zwróciłby samo `optimistic-` dla KAŻDEJ pozycji, czyli
  // duplikaty kluczy — dokładnie ta klasa defektu, którą ten moduł zamyka.
  // Wołający na PDP ma już guard `if (!variantId) return`; rzut chroni
  // przyszłe miejsca budowy.
  if (!variantId.trim()) {
    throw new Error('buildOptimisticLineItemId: variantId nie może być pusty');
  }
  return `${OPTIMISTIC_LINE_ITEM_ID_PREFIX}${variantId}`;
}

/**
 * Story v1.17.0/6.4 (DW-15-192, AD-74): pozycja optymistyczna NIE istnieje
 * w backendzie. Mutacja (zmiana ilości, usunięcie) z jej syntetycznym id
 * wysłałaby POST/DELETE na nieistniejący line item, a 4xx byłby połknięty —
 * wiersz znikał wizualnie i wracał po `refreshCart()` bez komunikatu.
 */
export function isOptimisticLineItemId(lineId: string | null | undefined): boolean {
  return typeof lineId === 'string' && lineId.startsWith(OPTIMISTIC_LINE_ITEM_ID_PREFIX);
}

export class OptimisticLineItemMutationError extends Error {
  readonly lineId: string;

  constructor(lineId: string, operation: 'update' | 'delete') {
    super(
      `Cannot ${operation} optimistic line item ${lineId}: it is not persisted yet (wait for cart refresh)`
    );
    this.name = 'OptimisticLineItemMutationError';
    this.lineId = lineId;
  }
}

/** Rzuca jawny błąd zamiast wysyłać mutację z syntetycznym id do SDK. */
export function assertPersistedLineItemId(lineId: string, operation: 'update' | 'delete'): void {
  if (isOptimisticLineItemId(lineId)) {
    throw new OptimisticLineItemMutationError(lineId, operation);
  }
}
