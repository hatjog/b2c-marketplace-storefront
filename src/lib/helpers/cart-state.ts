import type { HttpTypes } from '@medusajs/types';

import { isOptimisticLineItemId } from '@/lib/helpers/optimistic-line-item';
import type { Cart, CartState, CartStateLineItem } from '@/types/cart';

/**
 * Story v1.17.0/6.4 (DW-15-196): zawężenie zamiast rzutu. Pozycja z prawdziwym
 * id pochodzi z API (pełny `StoreCartLineItem`); pozycja z syntetycznym id jest
 * optymistyczna i nie ma kompletu pól.
 */
export function isPersistedLineItem(
  item: CartStateLineItem
): item is HttpTypes.StoreCartLineItem {
  return !isOptimisticLineItemId(item.id);
}

/**
 * Koszyk bez pozycji optymistycznych — dla powierzchni, które wymagają pełnych
 * pozycji (strona koszyka, mutacje). Pozycja optymistyczna nie istnieje w
 * backendzie, więc nie może być renderowana tam, gdzie da się ją zmienić.
 */
export function toPersistedCart(cart: CartState): Cart {
  const { items, ...rest } = cart;
  return items === undefined ? rest : { ...rest, items: items.filter(isPersistedLineItem) };
}

export function getCartItemCount(cart: CartState | null): number {
  return cart?.items?.reduce((acc, item) => acc + (item.quantity ?? 0), 0) || 0;
}
