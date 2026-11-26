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

/**
 * Brutto pozycji (przed rabatem) w jednostkach minor.
 *
 * Review 6.4 (R-1, R-2, R-4): `subtotal` pozycji z API jest NETTO także na rynku
 * z cenami brutto (`is_tax_inclusive`, `@medusajs/utils` totals/line-item), a
 * `unit_price` na rynku netto z adresem (tax_lines) też jest NETTO. Jedynym
 * brutto po obu stronach `refreshCart()` jest `original_total` pozycji.
 * Pozycja optymistyczna nie ma `original_total` — jej brutto to `total`.
 */
export function grossLineTotalMinor(item: CartStateLineItem): number {
  const quantity = item.quantity ?? 0;
  if (quantity <= 0) {
    return 0;
  }
  if (typeof item.original_total === 'number' && item.original_total > 0) {
    return item.original_total;
  }
  if (typeof item.unit_price === 'number') {
    return item.unit_price * quantity;
  }
  return grossUnitPriceMinor(item) * quantity;
}

/** Brutto ceny jednostkowej w jednostkach minor. */
export function grossUnitPriceMinor(item: CartStateLineItem): number {
  const quantity = item.quantity ?? 0;
  if (quantity <= 0) {
    return 0;
  }
  if (
    (typeof item.original_total === 'number' && item.original_total > 0) ||
    typeof item.unit_price === 'number'
  ) {
    return grossLineTotalMinor(item) / quantity;
  }
  // Brak `unit_price` = pozycja optymistyczna: brutto to `total`, nie `subtotal`.
  const gross = item.total ?? item.subtotal;
  return typeof gross === 'number' ? gross / quantity : 0;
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
 * Suma mini-carta (brutto) w jednostkach minor — zawsze Σ brutto pozycji.
 *
 * Review 6.4 (R-1, R-2): `cart.item_subtotal` z API jest NETTO (rynek brutto
 * bonbeauty i rynek netto z adresem), a okna optymistycznego nie da się
 * rozpoznać po id — ponowne dodanie wariantu zachowuje prawdziwe id. Liczymy
 * więc tę samą funkcją przed i po `refreshCart()`.
 */
export function miniCartSubtotalMinor(cart: CartState | null): number {
  return filterValidCartItems(cart?.items).reduce((sum, item) => sum + grossLineTotalMinor(item), 0);
}
