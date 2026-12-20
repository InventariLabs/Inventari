import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Card, LocationCombobox } from "@/module-sdk";

import { useSalesSettings, useSaveSettings } from "../hooks/useSales";

/** The place orders are dispatched from; empty means the warehouse's own default. */
export function SettingsCard() {
  const { t } = useTranslation("sales");
  const settings = useSalesSettings();
  const save = useSaveSettings();
  const [value, setValue] = useState("");
  useEffect(() => {
    setValue(settings.data?.dispatch_location_id ?? "");
  }, [settings.data?.dispatch_location_id]);
  return (
    <Card className="flex flex-wrap items-end gap-3 p-4">
      <div className="min-w-0 flex-[1_1_260px]">
        <h2 className="m-0 text-base font-semibold">{t("settings.title")}</h2>
        <p className="m-0 mt-1 text-sm text-on-muted">{t("settings.hint")}</p>
      </div>
      <div className="w-full sm:w-72">
        <LocationCombobox
          id="sales-dispatch-location"
          label={t("settings.dispatch")}
          title={t("settings.dispatch")}
          value={value}
          onChange={setValue}
          placeholder={t("settings.default")}
          searchPlaceholder={t("common.search")}
          emptyMessage={t("common.noResults")}
          clearable
          clearLabel={t("settings.default")}
        />
      </div>
      <Button
        variant="primary"
        isLoading={save.isPending}
        onClick={() => save.mutate(value || null)}
      >
        {t("common.save")}
      </Button>
    </Card>
  );
}
