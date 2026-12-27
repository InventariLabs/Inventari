import type { TFunction } from "i18next";

/**
 * What a key scope is called on screen. A scope the server knows and this screen does
 * not shows its own name.
 */
export function scopeLabel(scope: string, t: TFunction): string {
  if (scope === "printing") return t("api_keys:scopes.printing");
  if (scope === "sales_invoicing") return t("api_keys:scopes.sales_invoicing");
  return scope;
}
