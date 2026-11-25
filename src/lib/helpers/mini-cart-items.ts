import type { CartItem as MiniCartItem } from '@/components/organisms/MiniCartDrawer/MiniCartDrawer';
import { filterValidCartItems } from '@/lib/helpers/filter-valid-cart-items';
import { isOptimisticLineItemId } from '@/lib/helpers/optimistic-line-item';
import type { CartState, CartStateLineItem } from '@/types/cart';

/**
 * Story v1.17.0/6.4 (DW-15-193, AD-74): mini-cart pokazuje kwoty BRUTTO także
 * w oknie optymistycznym.
 *
 * Pozycja optymistyczna (PDP → `onAddToCart`) nie ma `unit_price`; jej `subtotal`
 * to `calculated_price_without_tax_number` (NETTO), a `total` to
 * `calculated_price_number` (BRUTTO). Wcześniej cena jednostkowa liczyła się z
 * `subtotal / quantity` — na rynku PL (23% VAT) 123 zł pokazywało się jako
 * 100 zł i skakało do brutto po `refreshCart()`.
 */

export function toMajor(amount: number | null | undefined): number {
  if (typeof amount !== 'number' || Number.isNaN(amount)) {
    return 0;
  }
  return amount / 100;
}

/** Brutto ceny jednostkowej w jednostkach minor. */
export function grossUnitPriceMinor(item: CartStateLineItem): number {
  if (typeof item.unit_price === 'number') {
    return item.unit_price;
  }
  const quantity = item.quantity ?? 0;
  if (quantity <= 0) {
    return 0;
  }
  // Brak `unit_price` = pozycja optymistyczna: brutto to `total`, nie `subtotal`.
  const gross = item.total ?? item.subtotal;
  return typeof gross === 'number' ? gross / quantity : 0;
}

/** Brutto pozycji (cena jednostkowa × ilość) w jednostkach minor. */
export function grossLineTotalMinor(item: CartStateLineItem): number {
  return grossUnitPriceMinor(item) * (item.quantity ?? 0);
}

export function mapMiniCartItems(cart: CartState | null, fallbackName: string): MiniCartItem[] {
  const validItems = filterValidCartItems(cart?.items);
  return validItems.map(item => ({
    id: item.id,
    name: item.product_title || item.title || fallbackName,
    imageUrl: item.thumbnail || undefined,
    quantity: item.quantity ?? 0,
    unitPrice: toMajor(grossUnitPriceMinor(item)),
    // DW-15-192: akcje na pozycji optymistycznej są wyłączone do `refreshCart()`.
    pending: isOptimisticLineItemId(item.id)
  }));
}

/**
 * Suma mini-carta w jednostkach minor. Poza oknem optymistycznym to wartość z
 * API (`item_subtotal`, ta sama co po `refreshCart()`); w oknie optymistycznym
 * `item_subtotal` jest sumą NETTO z PDP, więc liczymy brutto z pozycji.
 */
export function miniCartSubtotalMinor(cart: CartState | null): number {
  const items = cart?.items ?? [];
  if (!items.some(item => isOptimisticLineItemId(item.id))) {
    return cart?.item_subtotal ?? 0;
  }
  return filterValidCartItems(items).reduce((sum, item) => sum + grossLineTotalMinor(item), 0);
}
