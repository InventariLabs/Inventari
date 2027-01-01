import { useTranslation } from "react-i18next";
import type { LineItemSearchScope } from "@/modules/shared/components/LineItemsEditor/types";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";

/**
 * What a line search says about the place it is limited to (`scope`, with the
 * place's name and the way to change it) and about finding nothing there.
 */
export function useSearchScope({
  locationId,
  locationName,
  onChangeLocation,
  elsewhere,
  reserved,
}: {
  locationId: string | null | undefined;
  locationName: string | null | undefined;
  onChangeLocation: (() => void) | undefined;
  elsewhere: ProductSearchResult[];
  reserved: boolean;
}): { scope: LineItemSearchScope | undefined; emptyMessage: string } {
  const { t } = useTranslation("warehouse");
  const scope =
    locationId && locationName && onChangeLocation
      ? {
          hint: t("picker.inLocation", { location: locationName }),
          elsewhere,
          elsewhereLabel: (location: string) =>
            t("picker.inOtherLocation", { location }),
          changeLabel: t("picker.changeSource"),
          onChange: onChangeLocation,
        }
      : undefined;
  // With free stock found in other places, "reserved" is said of the source
  // alone.
  const emptyMessage = t(
    !reserved
      ? "picker.noResults"
      : elsewhere.length > 0
        ? "picker.allReservedHere"
        : "picker.allReserved",
  );
  return { scope, emptyMessage };
}
