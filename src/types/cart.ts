import type { HttpTypes } from '@medusajs/types';

export interface Cart extends HttpTypes.StoreCart {
  discount_subtotal?: number;
}

export interface StoreCartLineItemOptimisticUpdate extends Partial<HttpTypes.StoreCartLineItem> {
  /**
   * Wymagane mimo `Partial<>`: każda pozycja w `cart.items` musi mieć stabilną
   * tożsamość, bo listy koszyka (MiniCartDrawer, CartItemsProducts) kluczują po
   * `id`. Dla pozycji optymistycznej użyj `buildOptimisticLineItemId`
   * (`@/lib/helpers/optimistic-line-item`) — nigdy nie omijaj tego pola
   * rzutowaniem `as`.
   */
  id: string;
  subtotal?: number;
  total?: number;
  tax_total: number;
}

/**
 * Story v1.17.0/6.4 (DW-15-196): pozycja w stanie koszyka to ALBO pełna pozycja
 * z API, ALBO pozycja optymistyczna — typ nie udaje, że ta druga ma komplet pól.
 */
export type CartStateLineItem = HttpTypes.StoreCartLineItem | StoreCartLineItemOptimisticUpdate;

/** Stan koszyka w `CartProvider` (także w oknie optymistycznym) — bez rzutów `as Cart`. */
export interface CartState extends Omit<Cart, 'items'> {
  items?: CartStateLineItem[];
}
