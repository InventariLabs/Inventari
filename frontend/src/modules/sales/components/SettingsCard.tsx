import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import {
  Card,
  InlineQueryError,
  LocationCombobox,
  extractApiError,
} from "@/module-sdk";

import { useSalesSettings, useSaveSettings } from "../hooks/useSales";

/**
 * The place orders are dispatched from; empty means the warehouse's own default.
 *
 * It is saved as it is chosen: it sits on the prices screen, whose prices save
 * as their fields are left, and a Save button there would read as theirs.
 */
export function SettingsCard() {
  const { t } = useTranslation("sales");
  const settings = useSalesSettings();
  const save = useSaveSettings();
  // A choice on its way is shown; a refused one gives way to the stored place.
  const value =
    (save.isPending ? save.variables : settings.data?.dispatch_location_id) ??
    "";
  const choose = async (next: string) => {
    if (next === value) return;
    try {
      await save.mutateAsync(next || null);
      toast.success(t("settings.saved"));
    } catch (error) {
      toast.error(extractApiError(error, t("common:errors.actionFailed")));
    }
  };
  return (
    <Card className="flex flex-wrap items-end gap-3 p-4">
      <div className="min-w-0 flex-[1_1_260px]">
        <h2 className="m-0 text-base font-semibold">{t("settings.title")}</h2>
        <p className="m-0 mt-1 text-sm text-on-muted">{t("settings.hint")}</p>
      </div>
      {settings.isError && settings.data === undefined ? (
        // The stored place is unknown, so there is nothing to show or save.
        <InlineQueryError
          error={settings.error}
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <div className="w-full sm:w-72">
          <LocationCombobox
            id="sales-dispatch-location"
            label={t("settings.dispatch")}
            title={t("settings.dispatch")}
            value={value}
            onChange={(next) => void choose(next)}
            disabled={settings.data === undefined}
            placeholder={t("settings.default")}
            searchPlaceholder={t("common.search")}
            emptyMessage={t("common.noResults")}
            clearable
            clearLabel={t("settings.default")}
          />
        </div>
      )}
    </Card>
  );
}
