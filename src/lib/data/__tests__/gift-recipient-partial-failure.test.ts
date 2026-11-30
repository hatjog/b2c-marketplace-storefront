/**
 * v1.17.0 Story 6.3 (AC3, DW-15-008) — częściowa porażka zapisu odbiorcy
 * prezentu na N pozycjach (`updateGiftRecipientCartItems` →
 * `applyGiftRecipientToLineItems`).
 *
 * Mutant „powrót do `Promise.all` bez wycofania” czerwieni przypadki porażki
 * 2. z N pozycji: wynik nie niesie sygnału, a pozycja 1 zostaje ostemplowana.
 */
import { describe, expect, it, vi } from 'vitest';

import { applyGiftRecipientToLineItems, buildRollbackMetadata } from '@/lib/checkout/gift-recipient-update';

const ITEMS = [
  { id: 'li_1', quantity: 1, metadata: { note: 'a' } },
  { id: 'li_2', quantity: 1, metadata: null },
  { id: 'li_3', quantity: 1, metadata: {} }
];
const GIFT = { gift_recipient_send_timing: 'handover', gift_recipient_bound_to_voucher_issue: true };

/**
 * Wierna kopia `mergeMetadata` z @medusajs/utils 2.14.2
 * (dist/common/merge-metadata.js) — tak backend zapisuje `metadata` pozycji
 * w `updateLineItemInCart`: klucz nieobecny w łacie ZOSTAJE, `""` usuwa klucz.
 * Storefront nie ma @medusajs/utils w zależnościach, stąd kopia 1:1.
 */
function medusaMergeMetadata(
  metadata: Record<string, unknown>,
  metadataToMerge: Record<string, unknown>
): Record<string, unknown> {
  const merged = { ...metadata };
  for (const [key, value] of Object.entries(metadataToMerge)) {
    if (value === '') {
      delete merged[key];
      continue;
    }
    merged[key] = value;
  }
  return merged;
}

/** Atrapa KOSZYKA: trzyma metadane pozycji, SCALA zapisy jak Medusa i odrzuca wskazane zapisy. */
function cartDouble(failOn: (lineItemId: string, call: number) => boolean) {
  const state = new Map<string, Record<string, unknown>>(
    ITEMS.map(item => [item.id, { ...(item.metadata ?? {}) }])
  );
  const calls = new Map<string, number>();
  const update = vi.fn(async (lineItemId: string, body: { metadata: Record<string, unknown> }) => {
    const call = (calls.get(lineItemId) ?? 0) + 1;
    calls.set(lineItemId, call);
    if (failOn(lineItemId, call)) throw new Error(`update ${lineItemId} failed`);
    state.set(lineItemId, medusaMergeMetadata(state.get(lineItemId) ?? {}, body.metadata));
  });
  return { state, update };
}

describe('Story 6.3 AC3 — zapis odbiorcy prezentu przy częściowej porażce', () => {
  it('wszystkie pozycje zapisane ⇒ `saved`', async () => {
    const cart = cartDouble(() => false);
    const result = await applyGiftRecipientToLineItems(ITEMS, GIFT, cart.update);
    expect(result).toEqual({ status: 'saved', updatedLineItemIds: ['li_1', 'li_2', 'li_3'] });
    expect([...cart.state.values()].every(meta => meta.is_gift === true)).toBe(true);
  });

  it('porażka 2. z 3 pozycji ⇒ wycofanie zapisanych i wynik `failed` z sygnałem; koszyk NIE jest mieszany', async () => {
    const cart = cartDouble((id, call) => id === 'li_2' && call === 1);
    const result = await applyGiftRecipientToLineItems(ITEMS, GIFT, cart.update);
    expect(result).toEqual({
      status: 'failed',
      failedLineItemIds: ['li_2'],
      rolledBackLineItemIds: ['li_1', 'li_3']
    });
    // Żadna pozycja nie zostaje ostemplowana prezentem — metadane sprzed zapisu.
    expect(cart.state.get('li_1')).toEqual({ note: 'a' });
    expect(cart.state.get('li_3')).toEqual({});
    expect([...cart.state.values()].some(meta => meta.is_gift === true)).toBe(false);
  });

  it('porażka 2. z N i nieudane wycofanie ⇒ `partial` nazywa pozycje w OBU stanach', async () => {
    const cart = cartDouble((id, call) => (id === 'li_2' && call === 1) || (id === 'li_1' && call === 2));
    const result = await applyGiftRecipientToLineItems(ITEMS, GIFT, cart.update);
    expect(result).toEqual({
      status: 'partial',
      failedLineItemIds: ['li_2'],
      updatedLineItemIds: ['li_1']
    });
    expect(cart.state.get('li_1')?.is_gift).toBe(true);
    expect(cart.state.get('li_3')).toEqual({});
  });

  it('porażka wszystkich pozycji ⇒ `failed` bez wycofania (nic nie zapisano)', async () => {
    const cart = cartDouble(() => true);
    const result = await applyGiftRecipientToLineItems(ITEMS, GIFT, cart.update);
    expect(result).toEqual({
      status: 'failed',
      failedLineItemIds: ['li_1', 'li_2', 'li_3'],
      rolledBackLineItemIds: []
    });
    expect(cart.update).toHaveBeenCalledTimes(3);
  });

  it('wycofanie na scalaniu Medusy usuwa klucze dodane zapisem (mutant „pełna podmiana” czerwieni)', async () => {
    const cart = cartDouble((id, call) => id === 'li_3' && call === 1);
    const result = await applyGiftRecipientToLineItems(ITEMS, GIFT, cart.update);
    expect(result.status).toBe('failed');
    // Na scalaniu łata bez kluczy prezentu niczego nie cofa — po wycofaniu
    // pozycje mają DOKŁADNIE metadane sprzed zapisu.
    expect(cart.state.get('li_1')).toEqual({ note: 'a' });
    expect(cart.state.get('li_2')).toEqual({});
    for (const meta of cart.state.values()) {
      for (const key of ['is_gift', 'purchase_mode', ...Object.keys(GIFT)]) {
        expect(meta).not.toHaveProperty(key);
      }
    }
  });

  it('klucz istniejący przed zapisem wraca do poprzedniej wartości, nowy dostaje `""`', () => {
    expect(
      buildRollbackMetadata({ purchase_mode: 'self', note: 'a' }, { purchase_mode: 'gift', is_gift: true })
    ).toEqual({ purchase_mode: 'self', note: 'a', is_gift: '' });
  });
});
