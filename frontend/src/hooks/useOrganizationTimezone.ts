import { useCallback } from "react";

import { useOrganization } from "@/modules/settings/hooks/useOrganization";
import { formatDateInZone, type DateVariant } from "@/utils/formatters";

/**
 * The organization's timezone, `undefined` while unknown. Days the backend pins
 * to the organization's clock (e.g. an attestation deadline) must be shown in it,
 * not the browser's.
 */
export function useOrganizationTimezone(): string | undefined {
  const { data: organization } = useOrganization();
  return organization?.timezone ?? undefined;
}

/**
 * Formats a day pinned to the organization's calendar (see `formatDateInZone`),
 * using the browser zone until the organization loads. *variant* matches the
 * screen's own date shape.
 */
export function useFormatOrgDay(
  variant: DateVariant = "date",
): (value: string | null | undefined) => string {
  const timezone = useOrganizationTimezone();
  // Memoised so an effect depending on it (setting the page header) does not
  // loop.
  return useCallback(
    (value: string | null | undefined) =>
      formatDateInZone(value, timezone, { variant }),
    [timezone, variant],
  );
}
