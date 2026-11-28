/**
 * Story v1.17.0/6.4 AC1 (DW-15-192, AD-74): mutacje koszyka odrzucają
 * syntetyczne id pozycji optymistycznej ZANIM cokolwiek poleci do API.
 *
 * Mutant (strażnik `assertPersistedLineItemId` zdjęty z `updateLineItem` /
 * `deleteLineItem`) puszcza POST/DELETE na nieistniejący line item — wtedy
 * asercje „SDK nie wywołane” i „rzuca OptimisticLineItemMutationError” pękają.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/cache', () => ({
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
  unstable_cache: (fn: unknown) => fn
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, set: vi.fn(), delete: vi.fn() }),
  headers: async () => new Map()
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

const fetchQuery = vi.fn(async (..._args: unknown[]) => ({ ok: true, data: {} }));
const sdkDeleteLineItem = vi.fn(async (..._args: unknown[]) => ({}));
vi.mock('@/lib/config', () => ({
  fetchQuery: (...args: unknown[]) => fetchQuery(...args),
  sdk: { store: { cart: { deleteLineItem: (...args: unknown[]) => sdkDeleteLineItem(...args) } } }
}));
vi.mock('@/lib/data/cookies', () => ({
  getCartId: async () => 'cart_01STORY64',
  getAuthHeaders: async () => ({}),
  getCacheTag: async () => 'carts',
  getCacheOptions: async () => ({}),
  removeCartId: vi.fn(),
  setCartId: vi.fn(),
  setCompletedCartId: vi.fn()
}));

const { updateLineItem, deleteLineItem } = await import('../cart');
const { buildOptimisticLineItemId, isOptimisticLineItemId, OptimisticLineItemMutationError } =
  await import('@/lib/helpers/optimistic-line-item');

const OPTIMISTIC_ID = buildOptimisticLineItemId('variant_01STORY64');
const REAL_ID = 'cali_01STORY64REAL';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('isOptimisticLineItemId', () => {
  it('rozpoznaje id zbudowane przez buildOptimisticLineItemId', () => {
    expect(isOptimisticLineItemId(OPTIMISTIC_ID)).toBe(true);
  });
  it('nie myli prawdziwego id ani pustych wartości z optymistycznym', () => {
    expect(isOptimisticLineItemId(REAL_ID)).toBe(false);
    expect(isOptimisticLineItemId(undefined)).toBe(false);
    expect(isOptimisticLineItemId(null)).toBe(false);
  });
});

describe('updateLineItem — strażnik syntetycznego id', () => {
  it('odrzuca id pozycji optymistycznej jawnym błędem i nie woła API', async () => {
    await expect(updateLineItem({ lineId: OPTIMISTIC_ID, quantity: 2 })).rejects.toBeInstanceOf(
      OptimisticLineItemMutationError
    );
    expect(fetchQuery).not.toHaveBeenCalled();
  });
  it('kontrola: prawdziwe id dochodzi do API (strażnik nie blokuje wszystkiego)', async () => {
    await updateLineItem({ lineId: REAL_ID, quantity: 2 });
    expect(fetchQuery).toHaveBeenCalledTimes(1);
    expect(fetchQuery.mock.calls[0]?.[0]).toContain(`/line-items/${REAL_ID}`);
  });
});

describe('deleteLineItem — strażnik syntetycznego id', () => {
  it('odrzuca id pozycji optymistycznej jawnym błędem i nie woła SDK', async () => {
    await expect(deleteLineItem(OPTIMISTIC_ID)).rejects.toBeInstanceOf(
      OptimisticLineItemMutationError
    );
    expect(sdkDeleteLineItem).not.toHaveBeenCalled();
  });
  it('kontrola: prawdziwe id dochodzi do SDK', async () => {
    await deleteLineItem(REAL_ID);
    expect(sdkDeleteLineItem).toHaveBeenCalledTimes(1);
    expect(sdkDeleteLineItem.mock.calls[0]?.[1]).toBe(REAL_ID);
  });
});
