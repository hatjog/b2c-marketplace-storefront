import type { HttpTypes } from '@medusajs/types';

import { isOptimisticLineItemId } from '@/lib/helpers/optimistic-line-item';
import type {
  Cart,
  CartState,
  CartStateLineItem,
  StoreCartLineItemOptimisticUpdate
} from '@/types/cart';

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

function getItemsSummaryValues(items: CartStateLineItem[]) {
  return items.reduce(
    (acc, item) => ({
      item_subtotal: acc.item_subtotal + (item.subtotal || 0),
      total: acc.total + (item.total || 0),
      tax_total: acc.tax_total + (item.tax_total || 0)
    }),
    { item_subtotal: 0, total: 0, tax_total: 0 }
  );
}

/**
 * Aktualizacja optymistyczna po „Dodaj do koszyka” (wcześniej inline w
 * `CartProvider.handleAddToCart`; wydzielona, żeby była testowalna — review 6.4 R-1).
 *
 * Ponowne dodanie wariantu, który już jest w koszyku, zachowuje prawdziwe id
 * pozycji z API, więc okna optymistycznego nie widać po id. Dlatego obok
 * `subtotal`/`total` przeliczamy też `original_total` (brutto przed rabatem),
 * z którego mini-cart liczy cenę i sumę — inaczej zostałby stary `original_total`
 * dla starej ilości.
 */
export function applyOptimisticAdd(
  prev: CartState | null,
  newItem: StoreCartLineItemOptimisticUpdate,
  currency_code: string
): CartState | null {
  // DW-15-196: bez koszyka nie ma czego aktualizować optymistycznie — nie
  // budujemy „koszyka” z samej pozycji rzutem. Prawdziwy stan przyjdzie
  // z `refreshCart()` po `addToCart`.
  if (!prev) {
    return prev;
  }
  const currentItems: CartStateLineItem[] = prev.items || [];
  const isNewItemInCart = currentItems.some(({ variant_id }) => variant_id === newItem.variant_id);

  const updatedItems: CartStateLineItem[] = isNewItemInCart
    ? currentItems.map((currentItem): CartStateLineItem => {
        if (currentItem.variant_id !== newItem.variant_id) {
          return currentItem;
        }
        const newQuantity = (currentItem.quantity ?? 0) + (newItem?.quantity || 0);
        return {
          ...currentItem,
          quantity: newQuantity,
          subtotal: newQuantity * (newItem?.subtotal || 0),
          total: newQuantity * (newItem?.total || 0),
          original_total: newQuantity * (newItem?.total || 0),
          tax_total: newQuantity * (newItem?.tax_total || 0)
        };
      })
    : [...currentItems, newItem];

  const { item_subtotal, total, tax_total } = getItemsSummaryValues(updatedItems);

  return {
    ...prev,
    items: updatedItems,
    item_subtotal,
    total,
    tax_total,
    currency_code
  };
}
