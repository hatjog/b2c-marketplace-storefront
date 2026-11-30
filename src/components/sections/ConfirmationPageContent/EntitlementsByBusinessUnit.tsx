'use client';

/**
 * v1.17.0 Story 6.3 (AC1, AD-67, FR-17) — należne uprawnienia zamówienia
 * widoczne PER BUSINESS UNIT. Komponent prezentacyjny (bez sieci): dane
 * przychodzą z pollera karty (`/api/v1/entitlements?order_id=`).
 * `voucher_code` (instrument na okaziciela) NIE jest tu renderowany.
 */
import { useTranslations } from 'next-intl';

import {
  groupEntitlementsByBusinessUnit,
  type EntitlementData
} from '@/lib/confirmation/order-confirmation-view';

type Props = {
  orderKey: string;
  entitlements: readonly EntitlementData[];
};

export function EntitlementsByBusinessUnit({ orderKey, entitlements }: Props) {
  const t = useTranslations('confirmation');
  const groups = groupEntitlementsByBusinessUnit(entitlements);

  if (groups.length === 0) {
    return null;
  }

  return (
    <section
      data-testid="entitlements-by-business-unit"
      data-business-unit-count={String(groups.length)}
      aria-labelledby={`entitlements-heading-${orderKey}`}
    >
      <h3
        id={`entitlements-heading-${orderKey}`}
        className="heading-sm text-primary"
      >
        {t('entitlements_by_business_unit_title')}
      </h3>
      <ul className="mt-3 space-y-3">
        {groups.map(group => (
          <li
            key={group.key}
            className="rounded-[var(--bb-radius-card)] border border-[var(--bb-border-soft)] p-4"
            data-testid="entitlement-business-unit"
            data-business-unit={group.key}
            data-entitlement-count={String(group.entitlements.length)}
          >
            <p className="text-sm font-medium text-primary">
              {group.name ?? t('entitlements_business_unit_unknown')}
            </p>
            <ul className="mt-2 list-disc pl-5 text-sm text-secondary">
              {group.entitlements.map((entitlement, index) => (
                <li
                  key={`${group.key}-${index}`}
                  data-testid="entitlement-item"
                >
                  {entitlement.product_name ?? t('entitlement_item_fallback')}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
