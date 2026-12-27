import type { TFunction } from "i18next";

import type { components } from "@/types/api-generated";
import { formatMoney } from "@/utils/formatters";

export type WorkflowScope = components["schemas"]["WorkflowScope-Output"];
type WorkflowScopeCondition =
  components["schemas"]["WorkflowScopeCondition-Output"];

/** Settings that narrow what a workflow holds; equipment checkouts have none. */
const SETTINGS_PATHS: Record<string, string> = {
  document: "/warehouse/settings?section=approvals",
  purchase_order: "/purchase-orders/settings",
};

export function scopeSettingsPath(targetType: string): string | null {
  return SETTINGS_PATHS[targetType] ?? null;
}

/* Per-target phrase with a generic fallback; each key in its own t()
call for the catalogue check. */
function allPhrase(t: TFunction, targetType: string): string {
  switch (targetType) {
    case "document":
      return t("approvals:workflows.scope.allDocuments");
    case "purchase_order":
      return t("approvals:workflows.scope.allPurchaseOrders");
    case "equipment_checkout":
      return t("approvals:workflows.scope.allCheckouts");
    default:
      return t("approvals:workflows.scope.allOfKind");
  }
}

function nothingPhrase(t: TFunction, targetType: string): string {
  return targetType === "purchase_order"
    ? t("approvals:workflows.scope.nothingPurchaseOrders")
    : t("approvals:workflows.scope.nothing");
}

function valueAbovePhrase(
  t: TFunction,
  targetType: string,
  amount: string,
): string {
  switch (targetType) {
    case "document":
      return t("approvals:workflows.scope.documentsAbove", { amount });
    case "purchase_order":
      return t("approvals:workflows.scope.purchaseOrdersAbove", { amount });
    default:
      return t("approvals:workflows.scope.anythingAbove", { amount });
  }
}

function valueAboveOrUnpricedPhrase(
  t: TFunction,
  targetType: string,
  amount: string,
): string {
  switch (targetType) {
    case "document":
      return t("approvals:workflows.scope.documentsAboveOrUnpriced", {
        amount,
      });
    case "purchase_order":
      return t("approvals:workflows.scope.purchaseOrdersAboveOrUnpriced", {
        amount,
      });
    default:
      return t("approvals:workflows.scope.anythingAboveOrUnpriced", {
        amount,
      });
  }
}

function foreignCurrencyPhrase(
  t: TFunction,
  targetType: string,
  currency: string,
): string {
  switch (targetType) {
    case "document":
      return t("approvals:workflows.scope.documentsInAnotherCurrency", {
        currency,
      });
    case "purchase_order":
      return t("approvals:workflows.scope.foreignCurrency", { currency });
    default:
      return t("approvals:workflows.scope.anythingInAnotherCurrency", {
        currency,
      });
  }
}

function describeCondition(
  t: TFunction,
  targetType: string,
  condition: WorkflowScopeCondition,
): string {
  switch (condition.kind) {
    case "document_types":
      return t("approvals:workflows.scope.documentTypes", {
        types: condition.document_types
          .map((type) =>
            t(`approvals:dashboard.docTypes.${type}`, { defaultValue: type }),
          )
          .join(", "),
      });
    case "value_above": {
      const amount = formatMoney(condition.amount, condition.currency);
      return condition.unpriced_included
        ? valueAboveOrUnpricedPhrase(t, targetType, amount)
        : valueAbovePhrase(t, targetType, amount);
    }
    case "foreign_currency":
      return foreignCurrencyPhrase(t, targetType, condition.currency ?? "");
  }
}

/** Words the owning module's scope answer; never worked out here. */
export function describeWorkflowScope(
  t: TFunction,
  targetType: string,
  scope: WorkflowScope,
): string {
  if (scope.holds === "all") {
    return allPhrase(t, targetType);
  }
  if (scope.holds === "nothing") {
    return nothingPhrase(t, targetType);
  }
  return scope.conditions
    .map((condition) => describeCondition(t, targetType, condition))
    .join("; ");
}
