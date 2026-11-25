import { useCallback, useEffect, useState, type PropsWithChildren } from 'react';

import {
  addToCart as apiAddToCart,
  deleteLineItem as apiDeleteLineItem,
  updateLineItem as apiUpdateLineItem,
  retrieveCart
} from '@/lib/data/cart';
import type { EntitlementLineItemMetadata } from '@/lib/voucher/entitlement-metadata';
import type { AddToCartOutcome } from '@/lib/voucher/voucher-line-quantity';
import {
  isOptimisticLineItemId,
  OptimisticLineItemMutationError
} from '@/lib/helpers/optimistic-line-item';
import type { Cart, CartState, CartStateLineItem, StoreCartLineItemOptimisticUpdate } from '@/types/cart';

import { CartContext, type CartPurchaseMode } from './context';

interface CartProviderProps extends PropsWithChildren {
  cart: Cart | null;
}

export function CartProvider({ cart, children }: CartProviderProps) {
  const [cartState, setCartState] = useState<CartState | null>(cart);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isAddingItem, setIsAddingItem] = useState(false);
  const [isUpdatingItem, setIsUpdatingItem] = useState(false);
  const [isRemovingItem, setIsRemovingItem] = useState(false);
  // Story 5.5 — multi-vendor PDP seller selection state.
  // Story v160-cleanup-32 (TF-72) — added selectedSellerHandle for "visit seller" link propagation.
  const [selectedSellerId, setSelectedSellerId] = useState<string | null>(null);
  const [selectedSellerName, setSelectedSellerName] = useState<string | null>(null);
  // cleanup-12d AC1 / TF-72
  const [selectedSellerHandle, setSelectedSellerHandle] = useState<string | null>(null);
  const [purchaseMode, setPurchaseMode] = useState<CartPurchaseMode>('self');

  const setSelectedSeller = useCallback(
    (ctx: { id: string; name: string; handle?: string | null } | null) => {
      if (ctx === null) {
        setSelectedSellerId(null);
        setSelectedSellerName(null);
        setSelectedSellerHandle(null);
        return;
      }
      setSelectedSellerId(ctx.id);
      setSelectedSellerName(ctx.name);
      setSelectedSellerHandle(ctx.handle ?? null);
    },
    []
  );

  useEffect(() => {
    setCartState(cart);
  }, [cart]);

  const refreshCart = useCallback(async () => {
    try {
      const cartData = await retrieveCart();
      setCartState(cartData);
      return cartData;
    } catch (error) {
      console.error('Error fetching cart:', error);
      return null;
    }
  }, []);

  function handleAddToCart(newItem: StoreCartLineItemOptimisticUpdate, currency_code: string) {
    setCartState(prev => {
      // DW-15-196: bez koszyka nie ma czego aktualizować optymistycznie — nie
      // budujemy „koszyka” z samej pozycji rzutem `as Cart`. Prawdziwy stan
      // przyjdzie z `refreshCart()` po `addToCart`.
      if (!prev) {
        return prev;
      }
      const currentItems: CartStateLineItem[] = prev.items || [];
      const isNewItemInCart = currentItems.find(
        ({ variant_id }) => variant_id === newItem.variant_id
      );

      if (isNewItemInCart) {
        const updatedItems = currentItems.map((currentItem): CartStateLineItem => {
          if (currentItem.variant_id !== newItem.variant_id) {
            return currentItem;
          }

          const newQuantity = (currentItem.quantity ?? 0) + (newItem?.quantity || 0);
          return {
            ...currentItem,
            quantity: newQuantity,
            subtotal: newQuantity * (newItem?.subtotal || 0),
            total: newQuantity * (newItem?.total || 0),
            tax_total: newQuantity * (newItem?.tax_total || 0)
          };
        });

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

      const updatedItems: CartStateLineItem[] = [...currentItems, newItem];

      const { item_subtotal, total, tax_total } = getItemsSummaryValues(updatedItems);

      return {
        ...prev,
        items: updatedItems,
        item_subtotal,
        total,
        tax_total,
        currency_code
      };
    });
  }

  const updateCartItem = async (lineId: string, quantity: number) => {
    if (!cartState?.items) return;
    // DW-15-192: pozycja optymistyczna nie istnieje w backendzie — jawny błąd
    // (wołający pokazuje toast), zamiast połkniętego 4xx i „cofającego się” wiersza.
    if (isOptimisticLineItemId(lineId)) {
      throw new OptimisticLineItemMutationError(lineId, 'update');
    }

    setIsUpdatingItem(true);
    setIsUpdating(true);

    const optimisticCart = {
      ...cartState,
      items: cartState.items.map(item => (item.id === lineId ? { ...item, quantity } : item))
    };

    setCartState(optimisticCart);

    try {
      await apiUpdateLineItem({ lineId, quantity });
      await refreshCart();
    } catch (error) {
      console.error('Error updating item quantity:', error);
      await refreshCart();
    } finally {
      setIsUpdatingItem(false);
      setIsUpdating(false);
    }
  };

  const addToCart = async ({
    variantId,
    quantity,
    countryCode,
    selectedSellerId,
    selectedSellerName,
    selectedSellerHandle,
    purchaseMode,
    entitlement
  }: {
    variantId: string;
    quantity: number;
    countryCode: string;
    /** Story 5.5 — optional seller selection from multi-vendor PDP. */
    selectedSellerId?: string | null;
    /** Story 5.5 — denormalized seller name dla cart UI render. */
    selectedSellerName?: string | null;
    /** cleanup-12d AC1 / TF-72 — seller handle for "visit seller" link. */
    selectedSellerHandle?: string | null;
    /** W1-04 PDP gift/self mode. */
    purchaseMode?: CartPurchaseMode;
    /** Story 1.10.1 — embedded entitlement_profile triad for the
     *  stripe-payment-audit → issueEntitlementWithinPaymentTransaction →
     *  entitlement_instance INSERT chain (ADR-099 Layer 4 / ADR-118 Path Y).
     *  Derived at the PDP call site via `buildEntitlementLineItemMetadata`. */
    entitlement?: EntitlementLineItemMetadata;
  }): Promise<AddToCartOutcome> => {
    setIsAddingItem(true);
    setIsUpdating(true);

    try {
      const outcome = await apiAddToCart({
        variantId,
        quantity,
        countryCode,
        selectedSellerId,
        selectedSellerName,
        selectedSellerHandle,
        purchaseMode,
        entitlement
      });
      await refreshCart();
      return outcome;
    } catch (error) {
      console.error('Error adding product to cart:', error);
      await refreshCart();
      throw error;
    } finally {
      setIsAddingItem(false);
      setIsUpdating(false);
    }
  };

  const removeCartItem = async (lineId: string) => {
    if (!cartState?.items) return;
    // DW-15-192: patrz `updateCartItem`.
    if (isOptimisticLineItemId(lineId)) {
      throw new OptimisticLineItemMutationError(lineId, 'delete');
    }

    setIsRemovingItem(true);
    setIsUpdating(true);

    const optimisticCart = {
      ...cartState,
      items: cartState.items.filter(item => item.id !== lineId)
    };

    setCartState(optimisticCart);

    try {
      await apiDeleteLineItem(lineId);
      await refreshCart();
    } catch (error) {
      console.error('Error removing item from cart:', error);
      await refreshCart();
    } finally {
      setIsRemovingItem(false);
      setIsUpdating(false);
    }
  };

  function getItemsSummaryValues(items: CartStateLineItem[]) {
    return items.reduce(
      (acc, item) => ({
        item_subtotal: (acc.item_subtotal || 0) + (item.subtotal || 0),
        total: (acc.total || 0) + (item.total || 0),
        tax_total: (acc.tax_total || 0) + (item.tax_total || 0)
      }),
      { item_subtotal: 0, total: 0, tax_total: 0 }
    );
  }

  return (
    <CartContext.Provider
      value={{
        cart: cartState,
        onAddToCart: handleAddToCart,
        addToCart,
        removeCartItem,
        updateCartItem,
        refreshCart,
        isUpdating,
        isAddingItem,
        isUpdatingItem,
        isRemovingItem,
        selectedSellerId,
        selectedSellerName,
        selectedSellerHandle,
        setSelectedSeller,
        purchaseMode,
        setPurchaseMode
      }}
    >
      {children}
    </CartContext.Provider>
  );
}
