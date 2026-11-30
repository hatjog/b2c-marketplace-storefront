// Czysty moduł (bez `'use server'`): orkiestracja zapisu odbiorcy prezentu na N pozycjach koszyka.

/**
 * v1.17.0 Story 6.3 (AC3, DW-15-008): wynik zapisu odbiorcy prezentu na N
 * pozycjach. Do tej story `Promise.all` odrzucał po częściowym powodzeniu —
 * część pozycji zostawała ostemplowana `is_gift`+odbiorca, reszta nie, a
 * formularz pokazywał ogólne „nie zapisano" bez odświeżenia: koszyk w stanie
 * MIESZANYM bez sygnału.
 *
 * Teraz: `allSettled`, przy częściowej porażce próba WYCOFANIA zapisanych
 * pozycji do metadanych sprzed zapisu, a wynik NAZYWA stan koszyka:
 *  - `saved` — wszystkie pozycje zapisane,
 *  - `failed` — żadna pozycja nie została w nowym stanie (porażka całości albo
 *    udane wycofanie) — koszyk spójny, ponowny zapis jest bezpieczny,
 *  - `partial` — wycofanie się nie powiodło: koszyk JEST mieszany i wynik
 *    wymienia pozycje w obu stanach (formularz mówi to kupującej i odświeża).
 */
export type GiftRecipientUpdateResult =
  | { status: 'saved'; updatedLineItemIds: string[] }
  | { status: 'failed'; failedLineItemIds: string[]; rolledBackLineItemIds: string[] }
  | { status: 'partial'; failedLineItemIds: string[]; updatedLineItemIds: string[] };

type GiftLineItem = { id: string; quantity: number; metadata?: Record<string, unknown> | null };
type UpdateLineItemFn = (lineItemId: string, body: { quantity: number; metadata: Record<string, unknown> }) => Promise<unknown>;

/** Wartość, którą `mergeMetadata` (Medusa) traktuje jako usunięcie klucza. */
export const MEDUSA_METADATA_DELETE_VALUE = '';

/**
 * Łata wycofania: dla każdego klucza zapisanego przez prezent — wartość sprzed
 * zapisu, a gdy klucza wcześniej nie było — `""` (usunięcie przy scaleniu).
 * Pozostałe klucze sprzed zapisu powtarzane bez zmian.
 */
export function buildRollbackMetadata(
  original: Record<string, unknown>,
  writtenPatch: Record<string, unknown>
): Record<string, unknown> {
  const patch: Record<string, unknown> = { ...original };
  for (const key of Object.keys(writtenPatch)) {
    patch[key] = Object.prototype.hasOwnProperty.call(original, key)
      ? original[key]
      : MEDUSA_METADATA_DELETE_VALUE;
  }
  return patch;
}

/** Czysta orkiestracja zapisu + wycofania — mierzalna bez sieci i bez `'use server'` I/O. */
export async function applyGiftRecipientToLineItems(
  items: readonly GiftLineItem[],
  giftRecipientMetadata: Record<string, unknown>,
  updateLineItem: UpdateLineItemFn
): Promise<GiftRecipientUpdateResult> {
  const writtenPatch: Record<string, unknown> = {
    purchase_mode: 'gift',
    is_gift: true,
    ...giftRecipientMetadata
  };
  const settled = await Promise.allSettled(
    items.map(item =>
      updateLineItem(item.id, {
        quantity: item.quantity,
        metadata: { ...(item.metadata ?? {}), ...writtenPatch }
      })
    )
  );
  const updated = items.filter((_, index) => settled[index].status === 'fulfilled');
  const failedLineItemIds = items
    .filter((_, index) => settled[index].status === 'rejected')
    .map(item => item.id);

  if (failedLineItemIds.length === 0) {
    return { status: 'saved', updatedLineItemIds: updated.map(item => item.id) };
  }

  // Wycofanie zapisanych pozycji do metadanych SPRZED zapisu. Medusa SCALA
  // metadane (`mergeMetadata` w @medusajs/utils 2.14.2: klucz nieobecny w łacie
  // zostaje), więc łata wycofania musi JAWNIE usuwać klucze dodane zapisem —
  // wartość `""` jest dla `mergeMetadata` usunięciem klucza.
  const rollback = await Promise.allSettled(
    updated.map(item =>
      updateLineItem(item.id, {
        quantity: item.quantity,
        metadata: buildRollbackMetadata(item.metadata ?? {}, writtenPatch)
      })
    )
  );
  const stillUpdated = updated.filter((_, index) => rollback[index].status === 'rejected');
  if (stillUpdated.length === 0) {
    return {
      status: 'failed',
      failedLineItemIds,
      rolledBackLineItemIds: updated.map(item => item.id)
    };
  }
  return {
    status: 'partial',
    failedLineItemIds,
    updatedLineItemIds: stillUpdated.map(item => item.id)
  };
}
