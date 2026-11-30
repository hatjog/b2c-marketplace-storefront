'use client';

/**
 * v1.15.0 Story 3.7 — powierzchnia JEDNEGO zamówienia zakupu.
 *
 * Do tej story cała ta zawartość siedziała w `ConfirmationPageContent`, który
 * przyjmował `orderId: string` i wołał trzy fetch'e dla JEDNEGO identyfikatora.
 * Zakup u dwóch sprzedawców pokazywał wtedy jedno zamówienie i nic nie mówiło,
 * że drugie istnieje.
 *
 * Rozbicie na kartę jest tu warunkiem poprawności, nie estetyką: każde
 * zamówienie ma WŁASNY cykl życia (własny odczyt, własne odpytywanie, własny
 * stan terminalny). Hooki nie mogą być wołane w pętli po tablicy o zmiennej
 * długości, więc jedno zamówienie = jedna instancja komponentu = jeden
 * niezależny poller. Brak danych dla jednego zamówienia jest STANEM TEGO
 * ZAMÓWIENIA, a nie powodem, żeby wypadło z listy (AC1).
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { useLocale, useTranslations } from 'next-intl';

import LocalizedClientLink from '@/components/molecules/LocalizedLink/LocalizedLink';
import {
  createConfirmationPoller,
  type ConfirmationPollStop,
  type ConfirmationReadHealth
} from '@/lib/confirmation/confirmation-poller';
import {
  isGiftOrder,
  localeTag,
  resolveDeliveryMethod,
  resolveRecipient,
  toCssImageUrl,
  type EntitlementData,
  type OrderData,
  type PaymentStatusData
} from '@/lib/confirmation/order-confirmation-view';
import {
  buildConfirmationStepperStateFrom,
  getGeneratingElapsedSeconds,
  isFailureConfirmationStatus,
  isSecondTierGenerating,
  isTerminalConfirmationStatus,
  maskEmail,
  type VoucherPipelineStatus
} from '@/lib/confirmation/order-confirmed-stepper';
import {
  resolveGiftCue,
  resolveVoucherRuleBadges,
  resolveVoucherThumbnail,
  type ConfirmationOrderOutcome
} from '@/lib/confirmation/order-confirmed-surface';
import { convertToLocale } from '@/lib/helpers/money';
import { cn } from '@/lib/utils';

import { EntitlementsByBusinessUnit } from './EntitlementsByBusinessUnit';

function formatMoney(value: number, currencyCode: string | null, locale: string): string {
  const currency = (currencyCode ?? '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    return '—';
  }

  try {
    return convertToLocale({
      amount: value,
      currency_code: currency,
      locale: localeTag(locale),
      isMinorUnit: true
    });
  } catch {
    return '—';
  }
}

function formatTime(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;

  return new Intl.DateTimeFormat(localeTag(locale), {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(parsed);
}

/**
 * Rada dla człowieka per stan terminalny porażki. Klucz `cta` jest opcjonalny —
 * stan bez wyjścia byłby ślepym zaułkiem, więc każdy z nich JEDNO wyjście ma.
 */
const FAILURE_COPY: Record<
  'delivery_failed' | 'payment_failed' | 'timed_out',
  { titleKey: string; bodyKey: string; ctaKey: string; testId: string }
> = {
  delivery_failed: {
    titleKey: 'terminal_delivery_failed_title',
    bodyKey: 'terminal_delivery_failed_body',
    ctaKey: 'terminal_delivery_failed_cta',
    testId: 'order-terminal-delivery-failed'
  },
  payment_failed: {
    titleKey: 'terminal_payment_failed_title',
    bodyKey: 'terminal_payment_failed_body',
    ctaKey: 'terminal_payment_failed_cta',
    testId: 'order-terminal-payment-failed'
  },
  timed_out: {
    titleKey: 'terminal_timed_out_title',
    bodyKey: 'terminal_timed_out_body',
    ctaKey: 'terminal_timed_out_cta',
    testId: 'order-terminal-timed-out'
  }
};

const STOP_COPY: Record<
  ConfirmationPollStop,
  { titleKey: string; bodyKey: string; testId: string }
> = {
  access_denied_guest: {
    titleKey: 'terminal_access_denied_guest_title',
    bodyKey: 'terminal_access_denied_guest_body',
    testId: 'order-terminal-access-denied-guest'
  },
  access_denied: {
    titleKey: 'terminal_access_denied_title',
    bodyKey: 'terminal_access_denied_body',
    testId: 'order-terminal-access-denied'
  },
  order_not_found: {
    titleKey: 'terminal_order_not_found_title',
    bodyKey: 'terminal_order_not_found_body',
    testId: 'order-terminal-not-found'
  }
};

/**
 * Klucz komunikatu dla czytnika ekranu — JAWNA mapa zamiast `t(\`status_${…}\`)`.
 *
 * Review-fix INFO-1: klucz budowany z szablonu nie jest statycznie
 * rozstrzygalny, więc bramka `i18n-namespace-key-resolves` nie miała go jak
 * sprawdzić — następna wartość dopisana do `VoucherPipelineStatus` przeszłaby
 * przez bramkę BEZ klucza i wyszła dopiero na powierzchni. `Record` po pełnym
 * enumie sprawia, że to TypeScript wymusza komplet przy każdym rozszerzeniu.
 */
const STATUS_ANNOUNCEMENT_KEYS: Record<VoucherPipelineStatus, string> = {
  pending_payment: 'status_pending_payment',
  paid: 'status_paid',
  voucher_generating: 'status_voucher_generating',
  voucher_issued: 'status_voucher_issued',
  email_sent: 'status_email_sent',
  recipient_opened: 'status_recipient_opened',
  delivery_retrying: 'status_delivery_retrying',
  delivery_failed: 'status_delivery_failed',
  payment_failed: 'status_payment_failed',
  timed_out: 'status_timed_out',
  unknown: 'status_unknown'
};

/**
 * Jak ta karta wypada dla NAGŁÓWKA strony (review-fix MEDIUM-1).
 * `pending` znaczy „jeszcze nie wiadomo" — nie „w porządku".
 */
export type OrderCardOutcome = ConfirmationOrderOutcome;

/** Twardy zegar jednorazowego odczytu zamówienia (review-fix MEDIUM-2/3). */
const ORDER_READ_TIMEOUT_MS = 15_000;

export type OrderConfirmationCardProps = {
  orderId: string;
  /** 1-based pozycja w zakupie; `null`, gdy zakup ma jedno zamówienie. */
  position: number | null;
  /** Liczba zamówień renderowanych na tej powierzchni. */
  total: number;
  onGuestDetected?: (orderId: string, isGuest: boolean) => void;
  /** Podnosi stan karty do rodzica, żeby nagłówek nie ogłaszał sukcesu nad porażką. */
  onOutcome: (orderId: string, outcome: OrderCardOutcome) => void;
};

export function OrderConfirmationCard({
  orderId,
  position,
  total,
  onGuestDetected,
  onOutcome
}: OrderConfirmationCardProps) {
  const t = useTranslations('confirmation');
  const locale = useLocale();

  const [order, setOrder] = useState<OrderData | null>(null);
  const [orderError, setOrderError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const [pipelineStatus, setPipelineStatus] = useState<VoucherPipelineStatus>('unknown');
  const [statusData, setStatusData] = useState<PaymentStatusData | null>(null);
  const [entitlements, setEntitlements] = useState<EntitlementData[]>([]);
  const [readHealth, setReadHealth] = useState<ConfirmationReadHealth>('ok');
  const [stopReason, setStopReason] = useState<ConfirmationPollStop | null>(null);
  /** Liczba wykonanych zapytań — pokazywana wyłącznie maszynie (data-*), dla AC4. */
  const [requestCount, setRequestCount] = useState(0);
  const [pollFinished, setPollFinished] = useState(false);
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);

  const [fallbackGeneratingStartedAtMs, setFallbackGeneratingStartedAtMs] = useState<number | null>(
    null
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  const guestCallbackRef = useRef(onGuestDetected);
  guestCallbackRef.current = onGuestDetected;

  const outcomeCallbackRef = useRef(onOutcome);
  outcomeCallbackRef.current = onOutcome;

  // ── Odczyt danych zamówienia (jednorazowy — treść zamówienia się nie zmienia) ──
  //
  // Review-fix MEDIUM-3: żądanie ma WŁASNY twardy zegar. Bez niego zwis
  // połączenia (serwer przyjmuje i nigdy nie odpowiada) zostawiał
  // NIESKOŃCZONY skeleton — gałąź `if (loading)` wraca przed blokiem porażki,
  // więc nawet wejście pollera w stan terminalny go nie zdejmowało. To jest
  // ten sam obraz, który AC3 nazywa defektem, tylko osiągnięty inną drogą.
  useEffect(() => {
    let cancelled = false;

    async function loadOrder() {
      try {
        const res = await fetch(`/api/v1/orders/${orderId}`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(ORDER_READ_TIMEOUT_MS)
        });
        if (!res.ok) {
          if (!cancelled) {
            setOrderError(true);
            setLoading(false);
          }
          return;
        }
        const data = (await res.json()) as OrderData;
        if (cancelled) return;
        setOrder(data);
        setLoading(false);
        guestCallbackRef.current?.(orderId, Boolean(data.is_guest_checkout));
      } catch {
        if (!cancelled) {
          setOrderError(true);
          setLoading(false);
        }
      }
    }

    void loadOrder();
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  // ── Odpytywanie stanu — z KOŃCEM (AC3) ────────────────────────────────────
  //
  // Pętla nie żyje już w tym pliku: dyscyplina (limit zegarowy, zbiór stanów
  // terminalnych, natychmiastowe zakończenie na 401/403/404) siedzi w
  // `createConfirmationPoller` i jest mierzalna bez renderowania strony.
  useEffect(() => {
    const poller = createConfirmationPoller<PaymentStatusData, EntitlementData>({
      orderId,
      callbacks: {
        onSnapshot(snapshot) {
          setPipelineStatus(snapshot.status);
          setStatusData(snapshot.paymentStatus);
          setEntitlements(snapshot.entitlements);
          setReadHealth(snapshot.readHealth);
          setRequestCount(snapshot.requestCount);
          setPaymentConfirmed(snapshot.paymentConfirmed);
          if (snapshot.terminal) {
            setPollFinished(true);
          }
        },
        onStop(reason, meta) {
          setStopReason(reason);
          setRequestCount(meta.requestCount);
          setPollFinished(true);
        }
      }
    });

    poller.start();
    return () => {
      poller.stop();
    };
  }, [orderId]);

  // ── Podniesienie stanu karty do rodzica (review-fix MEDIUM-1) ─────────────
  //
  // Nagłówek strony renderował „✓ Zamówienie potwierdzone" BEZWARUNKOWO, także
  // nad kartą mówiącą „Płatność nie doszła do skutku". Rodzic nie miał czym
  // tego rozstrzygnąć, bo karta trzymała `pipelineStatus` wyłącznie u siebie.
  const outcome: OrderCardOutcome =
    stopReason !== null || orderError
      ? 'read_failed'
      : isFailureConfirmationStatus(pipelineStatus)
        ? 'failed'
        : isTerminalConfirmationStatus(pipelineStatus)
          ? 'success'
          : 'pending';

  useEffect(() => {
    outcomeCallbackRef.current(orderId, outcome);
  }, [orderId, outcome]);

  const stepperState = useMemo(
    () => buildConfirmationStepperStateFrom(pipelineStatus, paymentConfirmed),
    [pipelineStatus, paymentConfirmed]
  );

  const generatingAnchorMs = useMemo(() => {
    if (pipelineStatus !== 'voucher_generating') {
      return null;
    }

    const trustedAnchor = order?.updated_at ? Date.parse(order.updated_at) : Number.NaN;
    if (Number.isFinite(trustedAnchor)) {
      return trustedAnchor;
    }

    return fallbackGeneratingStartedAtMs;
  }, [pipelineStatus, order?.updated_at, fallbackGeneratingStartedAtMs]);

  useEffect(() => {
    if (stepperState.activeStepId === 'voucher_generating') {
      setFallbackGeneratingStartedAtMs(current => current ?? Date.now());
      return;
    }

    setFallbackGeneratingStartedAtMs(null);
  }, [stepperState.activeStepId]);

  useEffect(() => {
    if (stepperState.activeStepId !== 'voucher_generating') {
      return;
    }

    const ticker = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);

    return () => {
      window.clearInterval(ticker);
    };
  }, [stepperState.activeStepId]);

  const elapsedSeconds = generatingAnchorMs
    ? getGeneratingElapsedSeconds(generatingAnchorMs, nowMs)
    : 0;
  const countdownSeconds = Math.max(0, 30 - elapsedSeconds);
  const showSecondTier =
    stepperState.activeStepId === 'voucher_generating' && isSecondTierGenerating(elapsedSeconds);

  const positionLabel =
    position !== null
      ? t('order_position', {
          index: position,
          total
        })
      : null;

  if (loading) {
    return (
      <section
        className="bb-section-shell"
        data-testid="order-confirmed-loading"
        data-order-id={orderId}
        role="status"
        aria-live="polite"
      >
        <div className="space-y-4">
          <div className="h-8 w-64 animate-pulse rounded bg-[var(--bb-surface-muted)] motion-reduce:animate-none" />
          <div className="h-4 w-96 animate-pulse rounded bg-[var(--bb-surface-muted)] motion-reduce:animate-none" />
          <div className="h-40 animate-pulse rounded bg-[var(--bb-surface)] motion-reduce:animate-none" />
        </div>
        <span className="sr-only">{t('loading')}</span>
      </section>
    );
  }

  // Brak danych zamówienia jest STANEM TEGO ZAMÓWIENIA — karta zostaje na
  // liście z własnym identyfikatorem, bo zniknięcie pozycji ukryłoby przed
  // kupującą fakt, że coś kupiła (AC1).
  if (orderError || !order) {
    return (
      <section
        className="bb-section-shell border border-[var(--bb-border-error)]"
        data-testid="order-confirmed-error"
        data-order-id={orderId}
        data-order-state="unavailable"
      >
        {positionLabel && <p className="bb-eyebrow">{positionLabel}</p>}
        <h2 className="heading-sm text-primary">{t('not_found')}</h2>
        <p className="mt-3 text-secondary">{t('error_description')}</p>
        <p
          className="mt-2 text-xs text-secondary"
          data-testid="order-confirmed-error-id"
        >
          {t('open_order_number_unavailable')}
        </p>
      </section>
    );
  }

  const isGift = isGiftOrder(order, entitlements);
  const recipient = resolveRecipient(order, entitlements);
  const fallbackMaskedEmail = order.masked_email ?? maskEmail(null);
  const paidTimestamp = formatTime(order.updated_at, locale);
  const recipientDisplay =
    recipient.name ?? (recipient.email ? maskEmail(recipient.email) : fallbackMaskedEmail);
  const giftCue = resolveGiftCue(isGift, recipientDisplay, order.items);

  const subcopy = isGift
    ? t('hero_sub_gift', { recipient: recipientDisplay })
    : t('hero_sub_self', { email: fallbackMaskedEmail });

  // v1.17.0 Story 6.3 (DW-15-344 p.1): numer widoczny to `display_id` — ten sam
  // co `/user/orders` i maile. Brak numeru jest NAZWANY, a nie zastąpiony
  // wewnętrznym ULID-em `order_01…`.
  const displayRef =
    order.display_id !== null && order.display_id !== undefined && String(order.display_id).trim()
      ? String(order.display_id)
      : null;
  const orderRef = displayRef;
  const deliveryMethod = resolveDeliveryMethod(order);
  const lastUpdated = formatTime(statusData?.last_checked_at ?? order.updated_at, locale);

  const failureCopy = isFailureConfirmationStatus(pipelineStatus)
    ? FAILURE_COPY[pipelineStatus as 'delivery_failed' | 'payment_failed' | 'timed_out']
    : null;
  const stopCopy = stopReason ? STOP_COPY[stopReason] : null;

  const onCopyOrderId = async () => {
    try {
      if (!orderRef) return;
      await navigator.clipboard.writeText(orderRef);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <article
      className="bb-section-shell space-y-6"
      data-testid="order-confirmation-card"
      data-order-id={orderId}
      data-pipeline-status={pipelineStatus}
      data-poll-finished={pollFinished ? 'true' : 'false'}
      data-poll-requests={String(requestCount)}
      data-read-health={readHealth}
      aria-labelledby={`order-card-heading-${orderId}`}
    >
      <header>
        {positionLabel && (
          <p
            className="bb-eyebrow"
            data-testid="order-position-label"
          >
            {positionLabel}
          </p>
        )}
        <h2
          id={`order-card-heading-${orderId}`}
          className="heading-sm text-primary"
          data-testid="order-card-heading"
        >
          {orderRef
            ? t('summary_order_id', { orderId: orderRef })
            : t('open_order_number_unavailable')}
        </h2>
        <p className="mt-2 text-secondary">{subcopy}</p>
      </header>

      {/* ── Stan terminalny porażki — jedna jasna rada, nie kod błędu ─────── */}
      {(failureCopy || stopCopy) && (
        <div
          className="rounded-[var(--bb-radius-card)] border border-[var(--bb-border-error)] bg-[var(--bb-icon-bg-error,#fef5f5)] p-4"
          data-testid={failureCopy?.testId ?? stopCopy?.testId}
          data-terminal-state={stopReason ?? pipelineStatus}
          role="alert"
        >
          <h3 className="text-sm font-medium text-primary">
            {t(failureCopy?.titleKey ?? stopCopy!.titleKey)}
          </h3>
          <p className="mt-2 text-sm text-secondary">
            {t(failureCopy?.bodyKey ?? stopCopy!.bodyKey)}
          </p>
          <LocalizedClientLink
            href="/user/orders"
            className="mt-3 inline-flex min-h-11 items-center justify-center rounded-full bg-action px-6 py-3 text-base font-medium text-action-on-primary hover:bg-action-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cta)]"
            data-testid="order-terminal-cta"
          >
            {failureCopy ? t(failureCopy.ctaKey) : t('recovery_cta')}
          </LocalizedClientLink>
        </div>
      )}

      {/* ── Odczyt zdegradowany — awaria NIE jest ciszą (AD-19) ───────────── */}
      {readHealth === 'degraded' && !failureCopy && !stopCopy && (
        <p
          className="rounded-[var(--bb-radius-card)] border border-[var(--bb-border-strong)] bg-[var(--bb-surface-muted)] p-3 text-sm text-primary"
          data-testid="order-read-degraded"
          role="status"
        >
          {t('read_degraded_notice')}
        </p>
      )}

      {pipelineStatus === 'delivery_retrying' && (
        <p
          className="rounded-[var(--bb-radius-card)] border border-[var(--bb-border-strong)] bg-[var(--bb-surface-muted)] p-3 text-sm text-primary"
          data-testid="order-delivery-retrying"
          role="status"
        >
          {t('delivery_retrying_notice')}
        </p>
      )}

      <section
        data-testid="voucher-stepper-section"
        aria-labelledby={`voucher-stepper-heading-${orderId}`}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3
            id={`voucher-stepper-heading-${orderId}`}
            className="heading-sm text-primary"
          >
            {t('stepper_title')}
          </h3>
          {lastUpdated && (
            <p
              className="text-xs text-secondary"
              data-testid="voucher-stepper-last-updated"
            >
              {t('last_checked_label', { timestamp: lastUpdated })}
            </p>
          )}
        </div>

        <div
          className="sr-only"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {t(STATUS_ANNOUNCEMENT_KEYS[pipelineStatus])}
        </div>

        <ol
          className="grid grid-cols-1 gap-4 rounded-[var(--bb-radius-card)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cta)] md:grid-cols-4"
          data-testid="voucher-stepper"
          role="list"
          tabIndex={0}
        >
          {stepperState.steps.map((step, index) => {
            const isActive = step.state === 'active';
            const isDone = step.state === 'done';

            return (
              <li
                key={step.id}
                className={cn(
                  'relative rounded-[var(--bb-radius-card)] border p-4 outline-none',
                  index > 0 &&
                    'md:before:absolute md:before:-left-4 md:before:top-8 md:before:h-px md:before:w-4 md:before:bg-[var(--gold)]',
                  isDone && 'border-[var(--gold)] bg-[var(--gold-light)]',
                  isActive &&
                    'border-[var(--gold)] bg-[var(--bb-surface-muted)] shadow-[var(--bb-shadow-card)]',
                  step.state === 'future' && 'border-[var(--bb-border-soft)] bg-[var(--bb-surface)]'
                )}
                data-step-id={step.id}
                data-step-state={step.state}
                aria-current={isActive ? 'step' : undefined}
              >
                <div
                  className={cn(
                    'mb-3 flex h-9 w-9 items-center justify-center rounded-full border text-sm font-medium',
                    isDone && 'border-[var(--gold)] bg-[var(--gold)] text-white',
                    isActive && 'border-[var(--gold)] bg-[var(--gold-light)] text-[var(--gold)]',
                    step.state === 'future' &&
                      'border-[var(--bb-border-soft)] bg-[var(--bb-surface)] text-secondary'
                  )}
                  aria-hidden="true"
                >
                  {isDone ? '✓' : index + 1}
                </div>
                <p
                  className={`label-sm ${isDone || isActive ? 'font-medium text-primary' : 'text-secondary'}`}
                >
                  {step.id === 'paid' ? `${t('step_paid_label')}${isDone ? ' ✓' : ''}` : null}
                  {step.id === 'voucher_generating' ? t('step_generating_label') : null}
                  {step.id === 'email_sent' ? t('step_sent_label') : null}
                  {step.id === 'recipient_opened' ? t('step_opened_label') : null}
                </p>
                <p className="mt-1 text-sm font-medium text-primary">
                  {isDone ? t('step_done') : null}
                  {isActive ? t('step_active') : null}
                  {step.state === 'future' ? t('step_future') : null}
                </p>
                <p className="mt-2 text-xs text-secondary">
                  {step.id === 'paid' ? t('step_paid_eta') : null}
                  {step.id === 'voucher_generating' ? t('step_generating_eta') : null}
                  {step.id === 'email_sent' ? t('step_sent_eta') : null}
                  {step.id === 'recipient_opened' ? t('step_opened_eta') : null}
                </p>
                {step.id === 'paid' && paidTimestamp && (
                  <p
                    className="mt-2 text-xs text-secondary"
                    data-testid="voucher-step-paid-timestamp"
                  >
                    {t('step_paid_timestamp', { timestamp: paidTimestamp })}
                  </p>
                )}
                {step.id === 'voucher_generating' && isActive && (
                  <p
                    className="mt-2 text-xs text-secondary"
                    data-testid="voucher-generating-countdown"
                    aria-live="off"
                  >
                    {t('generating_countdown', { seconds: String(countdownSeconds) })}
                  </p>
                )}
              </li>
            );
          })}
        </ol>

        {showSecondTier && (
          <p
            className="mt-4 rounded-[var(--bb-radius-card)] border border-[var(--bb-border-soft)] bg-[var(--bb-surface-muted)] p-3 text-sm text-secondary"
            data-testid="voucher-second-tier"
          >
            {t('second_tier_message', { elapsed: String(elapsedSeconds) })}
          </p>
        )}
      </section>

      {giftCue && (
        <section
          className="rounded-[var(--bb-radius-card)] border border-[var(--bb-border-strong)] bg-[var(--bb-surface-strong)] p-4"
          data-testid="gift-cue"
          aria-labelledby={`gift-cue-heading-${orderId}`}
        >
          <p className="bb-eyebrow">{t('gift_cue_eyebrow')}</p>
          <h3
            id={`gift-cue-heading-${orderId}`}
            className="heading-sm text-primary"
          >
            {t('gift_cue_title', { recipient: giftCue.recipient })}
          </h3>
          {giftCue.message ? (
            <blockquote
              className="mt-4 border-l-2 border-[var(--gold)] pl-4 text-base text-primary"
              data-testid="gift-cue-message"
            >
              {giftCue.message}
            </blockquote>
          ) : (
            <p
              className="mt-3 text-sm text-secondary"
              data-testid="gift-cue-message-missing"
            >
              {t('gift_cue_missing_message')}
            </p>
          )}
        </section>
      )}

      <EntitlementsByBusinessUnit
        orderKey={orderId}
        entitlements={entitlements}
      />

      <section
        data-testid="order-summary-section"
        aria-labelledby={`order-summary-heading-${orderId}`}
      >
        <h3
          id={`order-summary-heading-${orderId}`}
          className="heading-sm text-primary"
        >
          {t('summary_title')}
        </h3>

        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          <p
            className="font-medium text-primary"
            data-testid="order-summary-id"
          >
            {orderRef
              ? t('summary_order_id', { orderId: orderRef })
              : t('open_order_number_unavailable')}
          </p>
          {orderRef && (
          <button
            type="button"
            className="min-h-11 rounded-full border border-[var(--bb-border-strong)] px-4 py-1 text-xs text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cta)]"
            onClick={onCopyOrderId}
          >
            {copied ? t('summary_copied') : t('summary_copy')}
          </button>
          )}
        </div>

        <div
          className="mt-5 space-y-3"
          data-testid="order-summary-items"
        >
          {order.items.length === 0 && (
            <p className="text-sm text-secondary">{t('summary_empty')}</p>
          )}
          {order.items.map(item => {
            const thumbnailRaw = resolveVoucherThumbnail(item);
            const thumbnailCss = thumbnailRaw ? toCssImageUrl(thumbnailRaw) : null;
            const badges = resolveVoucherRuleBadges(item, t('badge_refund_30_days'));

            return (
              <div
                key={item.id ?? `${item.title}-${item.quantity}`}
                className="rounded-[var(--bb-radius-card)] border border-[var(--bb-border-soft)] p-3"
              >
                <div className="flex items-start gap-3">
                  <div
                    className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-[var(--bb-radius-card)] border border-[var(--bb-border-soft)] bg-[var(--bb-surface-muted)] bg-cover bg-center"
                    data-testid="voucher-thumbnail"
                    style={thumbnailCss ? { backgroundImage: thumbnailCss } : undefined}
                  >
                    {thumbnailCss ? (
                      <span className="sr-only">{item.title ?? t('summary_item_fallback')}</span>
                    ) : (
                      <span
                        className="text-xl text-[var(--gold)]"
                        aria-hidden="true"
                      >
                        ✦
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-medium text-primary">
                        {item.title ?? t('summary_item_fallback')}
                      </p>
                      <p className="text-sm text-primary">
                        {formatMoney(item.total, order.currency_code, locale)}
                      </p>
                    </div>
                    <p className="mt-1 text-xs text-secondary">
                      {t('summary_item_quantity', { quantity: item.quantity })}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {badges.validity && (
                        <span
                          className="badge-pill rounded-full border border-[var(--bb-border-strong)] bg-[var(--gold-light)] px-3 py-1 text-xs text-primary"
                          data-testid="voucher-validity-badge"
                        >
                          {t('badge_valid_until', { value: badges.validity })}
                        </span>
                      )}
                      <span
                        className="badge-pill rounded-full border border-[var(--bb-border-strong)] bg-[var(--bb-surface-muted)] px-3 py-1 text-xs text-primary"
                        data-testid="voucher-refund-badge"
                      >
                        {badges.refund}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div
          className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2"
          data-testid="order-summary-meta"
        >
          <div className="rounded-[var(--bb-radius-card)] border border-[var(--bb-border-soft)] p-3">
            <p className="text-xs text-secondary">{t('summary_delivery_method')}</p>
            <p className="mt-1 text-sm font-medium text-primary">
              {deliveryMethod === 'email' ? t('delivery_email') : null}
              {deliveryMethod === 'scheduled' ? t('delivery_scheduled') : null}
              {deliveryMethod === 'physical' ? t('delivery_physical') : null}
            </p>
          </div>

          <div className="rounded-[var(--bb-radius-card)] border border-[var(--bb-border-soft)] p-3">
            <dl className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-secondary">{t('summary_subtotal')}</dt>
                <dd className="text-primary">
                  {formatMoney(order.item_total, order.currency_code, locale)}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-secondary">{t('summary_fees')}</dt>
                <dd className="text-primary">
                  {formatMoney(order.shipping_total + order.tax_total, order.currency_code, locale)}
                </dd>
              </div>
              <div className="flex items-center justify-between border-t border-[var(--bb-border-soft)] pt-2 font-medium">
                <dt className="text-primary">{t('summary_total')}</dt>
                <dd className="text-primary">
                  {formatMoney(order.total, order.currency_code, locale)}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>
    </article>
  );
}
