import type { PartnerType } from "@/types";

/**
 * Partner role sets, mirroring Core (`app/schemas/partner.py`), here so any
 * module can use them without importing partners. A manufacturer and BOTH count
 * as suppliers in every dropdown and in backend validation.
 */
export const SUPPLIER_ROLE_TYPES: readonly PartnerType[] = [
  "SUPPLIER",
  "BOTH",
  "MANUFACTURER",
];

export const CUSTOMER_ROLE_TYPES: readonly PartnerType[] = ["CUSTOMER", "BOTH"];

/** Every partner type, in the order the form and the import offer them. */
export const PARTNER_TYPES: readonly PartnerType[] = [
  "SUPPLIER",
  "CUSTOMER",
  "BOTH",
  "SERVICE_PROVIDER",
  "MANUFACTURER",
  "EMPLOYEE",
];

export type PartnerRole = "supplier" | "customer";

/**
 * The single role the accepted types name, or null for both or neither (the
 * generic partner word).
 */
export function partnerRoleOf(
  roleTypes: readonly PartnerType[] | undefined,
): PartnerRole | null {
  if (!roleTypes) return null;
  const wantsCustomer = roleTypes.includes("CUSTOMER");
  const wantsSupplier = roleTypes.some(
    (type) => type === "SUPPLIER" || type === "MANUFACTURER",
  );
  if (wantsCustomer && !wantsSupplier) return "customer";
  if (wantsSupplier && !wantsCustomer) return "supplier";
  return null;
}

/**
 * Supplier or customer for a partner's type, as the server's
 * `partner_role_sentence_key`; null for both or neither.
 */
export function partnerRoleOfType(
  type: string | null | undefined,
): PartnerRole | null {
  if (!type) return null;
  const isCustomer = CUSTOMER_ROLE_TYPES.includes(type as PartnerType);
  const isSupplier = SUPPLIER_ROLE_TYPES.includes(type as PartnerType);
  if (isCustomer && !isSupplier) return "customer";
  if (isSupplier && !isCustomer) return "supplier";
  return null;
}
