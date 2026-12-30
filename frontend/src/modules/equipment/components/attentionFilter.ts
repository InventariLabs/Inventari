import type { TFunction } from "i18next";
import type { AssetFilter } from "@/modules/equipment/api/equipment_assets";

export type AssetAttention = NonNullable<AssetFilter["attention"]>;

export const ATTENTION_FILTERS = [
  "any",
  "overdue",
  "warranty_expired",
  "warranty_ending",
  "in_service",
] as const satisfies readonly AssetAttention[];

/** The narrowing an overview count opened, in words. */
export function attentionLabel(reason: AssetAttention, t: TFunction) {
  // Literal keys: the i18n gate cannot see a built one.
  const labels: Record<AssetAttention, string> = {
    any: t("equipment:list.attention.any"),
    overdue: t("equipment:list.attention.overdue"),
    warranty_expired: t("equipment:list.attention.warranty_expired"),
    warranty_ending: t("equipment:list.attention.warranty_ending"),
    in_service: t("equipment:list.attention.in_service"),
  };
  return labels[reason];
}
