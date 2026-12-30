import type { TFunction } from "i18next";
import type { AttentionStripChip } from "@/module-sdk";
import type { components } from "@/types/api-generated";

const listOf = (reason: string) => `/equipment/assets?attention=${reason}`;

/**
 * The overview's counts as chips, the total first; each opens the asset list
 * narrowed to what it counts. A reason with nothing in it gets no chip.
 */
export function toAttentionChips(
  counts: components["schemas"]["FleetAttentionCounts"] | undefined,
  t: TFunction,
): AttentionStripChip[] {
  if (!counts) return [];
  // Each branch has a literal key: the i18n gate cannot see a built one.
  const reasons = [
    {
      key: "overdue",
      severity: "expired",
      count: counts.overdue,
      label: t("equipment:dashboard.attention.chip_overdue", {
        count: counts.overdue,
      }),
    },
    {
      key: "warranty_expired",
      severity: "expired",
      count: counts.warranty_expired,
      label: t("equipment:dashboard.attention.chip_warranty_expired", {
        count: counts.warranty_expired,
      }),
    },
    {
      key: "warranty_ending",
      severity: "expiring",
      count: counts.warranty_ending,
      label: t("equipment:dashboard.attention.chip_warranty_ending", {
        count: counts.warranty_ending,
      }),
    },
    {
      key: "in_service",
      severity: "low",
      count: counts.in_service,
      label: t("equipment:dashboard.attention.chip_in_service", {
        count: counts.in_service,
      }),
    },
  ] as const;
  return [
    { key: "all", count: counts.total, href: listOf("any") },
    ...reasons
      .filter((reason) => reason.count > 0)
      .map((reason) => ({ ...reason, href: listOf(reason.key) })),
  ];
}
