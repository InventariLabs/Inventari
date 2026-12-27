import { useMemo } from "react";
import type { TFunction } from "i18next";
import { useModules } from "@/contexts/ModulesContext";

/**
 * A type belongs here once a module passes it to
 * `approvals_api.request_approval`, or its workflow cannot be created here. A
 * test reads those backend call sites.
 */
export const AVAILABLE_TARGET_TYPES = [
  "document",
  "purchase_order",
  "equipment_checkout",
] as const;

/** The module raising each type's requests; a switched-off one would guard nothing. */
const TARGET_TYPE_MODULES: Record<
  (typeof AVAILABLE_TARGET_TYPES)[number],
  string
> = {
  document: "warehouse",
  purchase_order: "purchase_orders",
  equipment_checkout: "equipment",
};

/** The target types a new workflow may be created for in this organization. */
function offeredTargetTypes(enabledModules: readonly string[]): string[] {
  return AVAILABLE_TARGET_TYPES.filter((type) =>
    enabledModules.includes(TARGET_TYPE_MODULES[type]),
  );
}

/** The target types the organization's switched-on modules can raise. */
export function useOfferedTargetTypes(): string[] {
  const { enabledModules } = useModules();
  return useMemo(() => offeredTargetTypes(enabledModules), [enabledModules]);
}

/** Every known type, so old workflows of unintegrated types still read. */
const TARGET_TYPE_LABEL_KEYS: Record<string, string> = {
  document: "workflows.targetType_document",
  equipment_checkout: "workflows.targetType_equipment_checkout",
  purchase_order: "workflows.targetType_purchase_order",
};

/** Resolve a target type to a translated label, falling back to the raw value. */
export function targetTypeLabel(t: TFunction, targetType: string): string {
  const key = TARGET_TYPE_LABEL_KEYS[targetType];
  return key ? t(key) : targetType;
}

/** A type without a page gets no link rather than a 404. */
const TARGET_PATHS: Record<string, (targetId: string) => string> = {
  document: (id) => `/warehouse/documents/${id}`,
  purchase_order: (id) => `/purchase-orders/${id}`,
  equipment_checkout: (id) => `/equipment/${id}`,
};

export function targetPath(
  targetType: string,
  targetId: string,
): string | null {
  const path = TARGET_PATHS[targetType];
  return path ? path(targetId) : null;
}
