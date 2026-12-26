import { useTranslation } from "react-i18next";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import { HiddenRecordsNotice } from "@/modules/shared/components/HiddenRecordsNotice";
import { useStockIncludesModuleRecords } from "../../hooks/useStockIncludesModuleRecords";

/**
 * Says why stock names places and products that the other lists do not: those
 * leave module records out while the setting is off, and stock counts
 * everything that lies somewhere.
 */
export function ModuleRecordsNotice() {
  const { t } = useTranslation(["inventory", "items"]);
  const showModuleData = useShowModuleData();
  const showsMoreThanOtherLists =
    useStockIncludesModuleRecords(!showModuleData);
  if (!showsMoreThanOtherLists) return null;
  return (
    <HiddenRecordsNotice
      message={t("inventory:stock.moduleRecords")}
      actionLabel={t("items:hidden.openSettings")}
    />
  );
}
