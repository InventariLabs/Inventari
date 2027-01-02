import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import {
  Card,
  InlineQueryError,
  LocationCombobox,
  Sheet,
  SheetBody,
  SheetHeader,
  extractApiError,
  useLocationsById,
} from "@/module-sdk";

import { useSalesSettings, useSaveSettings } from "../hooks/useSales";
import { DISPATCH_SCOPE } from "../lib/dispatchScope";

/**
 * The place orders are dispatched from; empty means the warehouse's own default, named
 * here, or a choice still to make when the warehouse has none. Saved as it is chosen:
 * a Save button here would read as the prices', which save on blur.
 */
function ShipsFromField() {
  const { t } = useTranslation("sales");
  const settings = useSalesSettings();
  const save = useSaveSettings();
  // A choice on its way is shown; a refused one gives way to the stored place.
  const value =
    (save.isPending ? save.variables : settings.data?.dispatch_location_id) ??
    "";
  const defaultId = settings.data?.default_dispatch_location_id;
  const defaultName = useLocationsById([defaultId]).byId.get(
    defaultId ?? "",
  )?.name;
  const defaultLabel = defaultName
    ? t("settings.defaultNamed", { name: defaultName })
    : t("settings.default");
  const choose = async (next: string) => {
    if (next === value) return;
    try {
      await save.mutateAsync(next || null);
      toast.success(t("settings.saved"));
    } catch (error) {
      toast.error(extractApiError(error, t("common:errors.actionFailed")));
    }
  };
  return settings.isError && settings.data === undefined ? (
    // The stored place is unknown, so there is nothing to show or save.
    <InlineQueryError
      error={settings.error}
      onRetry={() => void settings.refetch()}
    />
  ) : (
    <div className="w-full sm:w-72">
      <LocationCombobox
        id="sales-dispatch-location"
        scope={DISPATCH_SCOPE}
        label={t("settings.dispatch")}
        title={t("settings.dispatch")}
        value={value}
        onChange={(next) => void choose(next)}
        disabled={settings.data === undefined}
        placeholder={
          settings.data && !defaultId ? t("settings.choose") : defaultLabel
        }
        searchPlaceholder={t("common.search")}
        emptyMessage={t("common.noResults")}
        clearable={Boolean(defaultId)}
        clearLabel={defaultLabel}
      />
    </div>
  );
}

/** Where orders ship from, as a card beside the prices. */
export function SettingsCard() {
  const { t } = useTranslation("sales");
  return (
    <Card className="flex flex-wrap items-end gap-3 p-4">
      <div className="min-w-0 flex-[1_1_260px]">
        <h2 className="m-0 text-sm md:text-base font-semibold">
          {t("settings.title")}
        </h2>
        <p className="m-0 mt-1 text-sm text-on-muted">{t("settings.hint")}</p>
      </div>
      <ShipsFromField />
    </Card>
  );
}

/** The same choice on a phone, opened from the page's menu. */
export function ShipsFromSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  return (
    <Sheet open={open} onClose={onClose} aria-label={t("settings.title")}>
      <SheetHeader title={t("settings.title")} onClose={onClose} />
      <SheetBody className="space-y-4 p-5">
        <p className="m-0 text-sm text-on-secondary">{t("settings.hint")}</p>
        <ShipsFromField />
      </SheetBody>
    </Sheet>
  );
}
