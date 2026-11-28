/**
 * v1.15.0 Story 3.6 (AC2/AC3/AC4, NFR-2) — maszyna stanów POWROTU z 3D Secure.
 *
 * ── Dlaczego to w ogóle istnieje ───────────────────────────────────────────
 * Przy PEŁNYM przekierowaniu 3DS przeglądarka opuszcza stronę checkoutu, więc
 * kliencki `completeOrderAfterStripePayment` (jedyny wywołujący:
 * `StripePaymentElement.tsx:238`, wewnątrz `submitStripePayment` z
 * `redirect: 'if_required'`) NIGDY się nie wykonuje. Repo znało ten fakt
 * (`cart.ts:781-784`), ale wyciągało z niego wyłącznie wniosek o wcześniejszym
 * zapisie dowodu dostępu — nie o domknięciu koszyka. Efekt: ścieżka pełnego
 * przekierowania nie miała końca.
 *
 * Dodatkowo porzucenie uwierzytelnienia i odświeżenie strony powrotu kończą się
 * TYM SAMYM żądaniem GET na ten sam URL, a strona jest `force-dynamic` i przy
 * każdym renderze robiła dokładnie to samo. NFR-2 wymaga, żeby te dwie
 * sytuacje były ROZRÓŻNIALNE i żadna nie kończyła się ciszą.
 *
 * ── Dlaczego moduł jest czysty ─────────────────────────────────────────────
 * Decyzja jest oddzielona od I/O, żeby dało się ją zmierzyć WYKONANIEM na
 * wszystkich wejściach — łącznie z tymi, których nie da się wywołać bez żywego
 * Stripe'a (porzucony challenge). Test pęka, jeśli dwa różne wejścia zaczną
 * zwracać ten sam stan.
 */

import type { PaymentReturnIdentifier } from './payment-return-identifier';

/**
 * Parametry, które Stripe dokłada do `return_url`. Do v1.15.0 `searchParams`
 * było zadeklarowane w typie `Props` strony powrotu i NIGDY nieodczytane —
 * `redirect_status` i `payment_intent_client_secret` nie miały w repo ani
 * jednego konsumenta.
 */
export type StripeReturnParams = {
  /** POTRZEBNY: koreluje powrót z konkretną intencją płatności (diagnostyka, logi). */
  payment_intent?: string;
  /**
   * POTRZEBNY do rozstrzygnięcia: `failed` oznacza, że uwierzytelnienie zostało
   * porzucone albo odrzucone przez bank — bez tego porzucenie jest nieodróżnialne
   * od „jeszcze się nie zdążyło domknąć".
   */
  redirect_status?: string;
  /**
   * OBECNY, ale świadomie NIEUŻYWANY do decyzji: client_secret jest sekretem
   * przeglądarki i nie jest dowodem czegokolwiek po stronie serwera. Jest w
   * typie, żeby nazwać, że go widzimy i dlaczego go nie konsumujemy — a nie
   * po to, żeby dołożyć kolejny martwy mechanizm.
   */
  payment_intent_client_secret?: string;
  ambiguous: boolean;
};

export type PaymentReturnState =
  /** Koszyk domknięty, zamówienia rozwiązane. `reentry` = to jest odświeżenie/powrót. */
  | { state: 'confirmed'; orderIds: string[]; reentry: boolean }
  /** Uwierzytelnienie porzucone albo odrzucone — stan NAZWANY, nie „czekamy". */
  | {
      state: 'authentication_abandoned';
      reason: 'redirect_status_failed' | 'completion_produced_no_order';
    }
  /** Płatność w toku po stronie PSP (np. async push) — jedyny stan, w którym się odpytuje. */
  | {
      state: 'pending_confirmation';
      reason:
        | 'awaiting_psp'
        | 'return_interrupted'
        | 'completion_failed'
        | 'psp_not_terminal'
        | 'completion_in_progress';
    }
  /** Odczyt nie dowiódł kompletnego zakupu; mutacja byłaby niebezpieczna. */
  | {
      state: 'recovery_required';
      reason:
        | 'bridge_read_failed'
        | 'bridge_access_denied'
        | 'incomplete_order_set'
        | 'bridge_malformed'
        | 'outcome_marker_unavailable'
        | 'outcome_marker_capacity_exhausted'
        | 'cart_unavailable';
    }
  | {
      state: 'return_refused';
      reason:
        | 'identifier_out_of_domain'
        | 'not_a_cart'
        | 'no_stripe_confirmation'
        | 'cart_ownership_unproven'
        | 'payment_intent_mismatch'
        | 'ambiguous_return_parameters';
    }
  /** Identyfikator spoza dziedziny — błąd z nazwanym kodem, nigdy wartość domyślna. */
  | { state: 'identifier_out_of_domain' };

/**
 * Fakty zebrane przez warstwę serwerową PRZED podjęciem decyzji.
 *
 * `ordersBeforeCompletion` jest odczytem: jeśli koszyk już był domknięty, to
 * jest odświeżenie i domknięcia NIE inicjujemy ponownie (AC4 — odświeżenie jest
 * odczytem; AC2 — idempotencja).
 */
export type PaymentReturnFacts = {
  identifier: PaymentReturnIdentifier;
  params: StripeReturnParams;
  /** Zamówienia znalezione dla koszyka PRZED próbą domknięcia. */
  ordersBeforeCompletion: string[];
  /** Rozstrzygnięcie odczytu mostka przed mutacją. */
  bridgeReadState:
    | 'complete'
    | 'empty'
    | 'incomplete'
    | 'malformed'
    | 'read_failed'
    | 'access_denied';
  /** Czy warstwa serwerowa wykonała domknięcie w tym żądaniu. */
  completionAttempted: boolean;
  /** Zamówienia po domknięciu (puste, gdy domknięcia nie było albo nic nie dało). */
  ordersAfterCompletion: string[];
  /** Czy samo wywołanie domknięcia zwróciło porażkę transportową/workflow. */
  completionFailed: boolean;
};

export function decidePaymentReturnState(facts: PaymentReturnFacts): PaymentReturnState {
  const { identifier, params, ordersBeforeCompletion, completionAttempted, bridgeReadState } =
    facts;

  if (identifier.kind === null) {
    return { state: 'identifier_out_of_domain' };
  }

  // Identyfikator zamówienia — powrót prowadzi wprost na istniejące zamówienie.
  // To ZAWSZE ponowne wejście: zamówienie już istnieje, nie ma czego domykać.
  if (identifier.kind === 'order') {
    return { state: 'confirmed', orderIds: [identifier.value], reentry: true };
  }

  if (bridgeReadState === 'read_failed') {
    return { state: 'recovery_required', reason: 'bridge_read_failed' };
  }

  if (bridgeReadState === 'access_denied') {
    return { state: 'recovery_required', reason: 'bridge_access_denied' };
  }

  if (bridgeReadState === 'incomplete') {
    return { state: 'recovery_required', reason: 'incomplete_order_set' };
  }

  if (bridgeReadState === 'malformed') {
    return { state: 'recovery_required', reason: 'bridge_malformed' };
  }

  // Koszyk już domknięty ⇒ odświeżenie / cofnięcie strony. Czysty ODCZYT.
  if (ordersBeforeCompletion.length > 0) {
    return { state: 'confirmed', orderIds: ordersBeforeCompletion, reentry: true };
  }

  // Stripe powiedział wprost, że uwierzytelnienie się nie powiodło. Domykania
  // nie próbujemy — nie ma czego domykać, a cisza byłaby naruszeniem NFR-2.
  if (params.redirect_status === 'failed') {
    return { state: 'authentication_abandoned', reason: 'redirect_status_failed' };
  }

  if (!completionAttempted) {
    // Story 8.3 (AC1): powrót NIESIE intencję płatności, ale domknięcie nie
    // zostało podjęte (np. `redirect_status` inny niż `succeeded`, urwany
    // powrót). To jest przerwanie, a nie „nigdy nierozpoczęte" — do 8.3 oba
    // zlewały się w jeden `awaiting_psp`.
    if (params.payment_intent) {
      return { state: 'pending_confirmation', reason: 'return_interrupted' };
    }
    return { state: 'pending_confirmation', reason: 'awaiting_psp' };
  }

  if (facts.completionFailed) {
    return { state: 'pending_confirmation', reason: 'completion_failed' };
  }

  if (facts.ordersAfterCompletion.length > 0) {
    // Pierwsze wejście po udanym uwierzytelnieniu: koszyk domknięty TUTAJ,
    // serwerowo, niezależnie od tego, czy kod klienta się dokończył.
    return { state: 'confirmed', orderIds: facts.ordersAfterCompletion, reentry: false };
  }

  // Domknięcie wykonane, ale zamówienie nie powstało — płatność nie została
  // pobrana. To jest porzucenie, nie „czekamy w nieskończoność".
  return { state: 'authentication_abandoned', reason: 'completion_produced_no_order' };
}

/** Klucz i18n stanu — jeden punkt mapowania stan → namespace `payment_status`. */
export function paymentReturnStateKey(state: PaymentReturnState['state']): string {
  return `return_${state}`;
}

/**
 * Story 8.3 (AC1, FR-15) — trzy rozłączne cykle życia powrotu.
 *
 *  - `success`        — zakup potwierdzony (`confirmed`);
 *  - `never_started`  — brak JAKIEGOKOLWIEK śladu płatności w powrocie
 *                       (bez `payment_intent`, bez `redirect_status`) i brak
 *                       podjętego domknięcia: wyłącznie
 *                       `pending_confirmation/awaiting_psp` (identyfikator spoza
 *                       dziedziny jest `interrupted` — Story 6.1, DW-15-352 p.4);
 *  - `interrupted`    — każdy inny stan: powrót się zaczął i urwał.
 *
 * Przerwany NIGDY nie jest `success`: sukces wymaga stanu `confirmed`.
 */
export type PaymentReturnLifecycle = 'success' | 'interrupted' | 'never_started';

export function paymentReturnLifecycle(
  result: PaymentReturnState,
  params: Pick<StripeReturnParams, 'payment_intent' | 'redirect_status'>
): PaymentReturnLifecycle {
  if (result.state === 'confirmed') return 'success';
  const noPaymentTrace = !params.payment_intent && !params.redirect_status;
  if (
    noPaymentTrace &&
    result.state === 'pending_confirmation' &&
    result.reason === 'awaiting_psp'
  ) {
    return 'never_started';
  }
  return 'interrupted';
}

/**
 * Story 8.3 (AC1, ADR-233) — fakt „czy pobrano" z odczytu PSP po stronie
 * BACKENDU (`GET /store/carts/:id/payment-charge`), nigdy z `redirect_status`.
 * Błąd odczytu ⇒ `unknown`, nigdy domyślnie `not_charged`.
 */
export type PaymentChargeFact = 'charged' | 'not_charged' | 'unknown';

export function parsePaymentChargeFact(raw: unknown): PaymentChargeFact {
  const charge = (raw as { charge?: unknown } | null | undefined)?.charge;
  return charge === 'charged' || charge === 'not_charged' ? charge : 'unknown';
}

/** Klucz i18n komunikatu o pobraniu — namespace `payment_status`. */
export function paymentChargeMessageKey(charge: PaymentChargeFact): string {
  return `return_charge.${charge}`;
}

/**
 * v1.17.0 Story 6.1 (FR-16 T1, AD-67, AA-10, DW-15-390) — ZAMKNIĘTA tabela
 * stanów powrotu. Każdy wynik resolvera (stan × fakt pobrania × cykl życia)
 * trafia do DOKŁADNIE jednego wiersza; wiersz niesie klucz komunikatu, dalszy
 * krok i kanał. Lustro backendu: `GP/backend/packages/api/src/lib/payment/
 * payment-return-state-table.ts` (klucz treści maila == klucz wiersza strony);
 * parytet pilnuje bramka `closed-state-tables-parity`.
 *
 * Reguła nadrzędna: fakt `charged` NIGDY nie trafia do wiersza mówiącego
 * „nie pobraliśmy” — porażka completion po obciążeniu to „pobranie bez
 * zamówienia” (DW-15-390), a fakt `unknown` nigdy nie jest „nie pobrano”.
 */
export const PAYMENT_RETURN_ROWS = [
  'success',
  'not_charged',
  'charged_without_order',
  'unfinished',
  'never_started'
] as const;

export type PaymentReturnRow = (typeof PAYMENT_RETURN_ROWS)[number];

export type PaymentReturnNextStep =
  | 'none'
  | 'retry_without_second_charge'
  | 'recovery_auto_close_and_support'
  | 'finish_or_retry_without_second_charge'
  | 'start_checkout';

export type PaymentReturnChannel = 'screen' | 'confirmation_mail' | 'buyer_mail';

export type PaymentReturnTableRow = {
  /** Klucz w namespace `payment_status` (pola label/body/next_step/cta). */
  message_key: string;
  next_step: PaymentReturnNextStep;
  channels: readonly PaymentReturnChannel[];
};

export const PAYMENT_RETURN_STATE_TABLE: Record<PaymentReturnRow, PaymentReturnTableRow> = {
  success: {
    message_key: 'return_row_success',
    next_step: 'none',
    channels: ['screen', 'confirmation_mail']
  },
  not_charged: {
    message_key: 'return_row_not_charged',
    next_step: 'retry_without_second_charge',
    channels: ['screen']
  },
  charged_without_order: {
    message_key: 'return_row_charged_without_order',
    next_step: 'recovery_auto_close_and_support',
    channels: ['screen', 'buyer_mail']
  },
  unfinished: {
    message_key: 'return_row_unfinished',
    next_step: 'finish_or_retry_without_second_charge',
    channels: ['screen']
  },
  never_started: {
    message_key: 'return_row_never_started',
    next_step: 'start_checkout',
    channels: ['screen']
  }
};

export function resolvePaymentReturnRow(
  result: PaymentReturnState,
  charge: PaymentChargeFact | null | undefined,
  lifecycle: PaymentReturnLifecycle,
  chargeReason?: string | null
): PaymentReturnRow {
  if (result.state === 'confirmed') return 'success';
  // Pieniądze pobrane, zamówienia brak — niezależnie od gałęzi, która to
  // rozstrzygnęła (completion bez zamówienia, completion_failed, recovery).
  if (charge === 'charged') return 'charged_without_order';
  if (
    lifecycle === 'never_started' &&
    (charge === 'not_charged' || (charge === 'unknown' && chargeReason === 'no_payment_intent'))
  ) return 'never_started';
  // „Środki nie zostały pobrane” WYŁĄCZNIE z dowodem PSP (`not_charged`) i
  // przy rozstrzygniętym porzuceniu/odrzuceniu 3DS.
  if (charge === 'not_charged' && result.state === 'authentication_abandoned') {
    return 'not_charged';
  }
  return 'unfinished';
}

/** AA-10: stan wiersza dyspozycji wysyłki maila do kupującej. */
export type BuyerMailDispatch = 'queued' | 'sent' | 'deferred';

export function parseBuyerMailDispatch(raw: unknown): BuyerMailDispatch | null {
  const state = (raw as { buyer_mail?: { dispatch?: unknown } } | null | undefined)?.buyer_mail
    ?.dispatch;
  return state === 'queued' || state === 'sent' || state === 'deferred' ? state : null;
}

/**
 * AA-10: klucz komunikatu o mailu — tylko dla wiersza z kanałem `buyer_mail`
 * i tylko z odczytanej dyspozycji. Brak dyspozycji ⇒ `null`: strona NIE
 * deklaruje wysyłki.
 */
export function buyerMailNoticeKey(
  row: PaymentReturnRow,
  dispatch: BuyerMailDispatch | null | undefined
): string | null {
  if (!PAYMENT_RETURN_STATE_TABLE[row].channels.includes('buyer_mail')) return null;
  return dispatch ? `return_buyer_mail.${dispatch}` : null;
}

/**
 * DW-15-346 p.3/p.2 — nazwane odmowy ponownej inicjalizacji płatności:
 * `409 payment_intent_in_flight` (istniejąca intencja pobrana albo w toku) i
 * powód `no_payment_collection`. Inny kod ⇒ `null` (ogólny błąd płatności).
 */
export function paymentReinitRefusalMessageKey(code: unknown): string | null {
  if (code === 'payment_intent_in_flight') return 'return_reinit_refused.body';
  if (code === 'no_payment_collection') return 'return_no_payment_collection.body';
  return null;
}

/**
 * Story 6.1 (DW-15-346 p.3): `medusaError` w `initiatePaymentSession` gubi
 * kod odpowiedzi i zostawia tylko `message`. Odmowa backendu
 * (`payment-session-reinit-guard.ts`, 409 `payment_intent_in_flight`) ma
 * stały komunikat — rozpoznajemy go po prefiksie, nigdy nie pokazujemy go
 * klientce surowo.
 */
export const PAYMENT_INTENT_IN_FLIGHT_MESSAGE_PREFIX =
  'An existing payment is charged or in progress';

export function reinitRefusalCodeFromError(err: unknown): string | null {
  const code = (err as { code?: unknown; type?: unknown } | null | undefined)?.code;
  if (code === 'payment_intent_in_flight' || code === 'no_payment_collection') return code;
  const message = err instanceof Error ? err.message : '';
  return message.startsWith(PAYMENT_INTENT_IN_FLIGHT_MESSAGE_PREFIX)
    ? 'payment_intent_in_flight'
    : null;
}
