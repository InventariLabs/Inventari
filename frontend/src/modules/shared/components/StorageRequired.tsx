import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { EyeOff, MapPin, Plus, Settings } from "lucide-react";
import type { StorageLocation } from "@/types";
import { Button } from "@/components/ui/Button";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState";
import { useLocationOffer } from "@/module-sdk";
import type { LocationPickerPurpose } from "@/modules/shared/lib/locationPickerOffer";
import { NewLocationSheet } from "./NewLocationSheet";

interface StorageRequiredProps {
  /**
   * "screen" replaces a page that cannot work without a storage; "banner" sits
   * above content that still works; "field" sits under a form's empty storage
   * picker. The field variant creates the missing location in place even when
   * existing ones are hidden from general lists, and says so, so the reader
   * does not make a duplicate blind.
   */
  variant?: "screen" | "banner" | "field";
  /** Called after the first storage exists, with the storage just created. */
  onCreated?: (storage: StorageLocation) => void;
  /**
   * What the picker above this is for. It must match the caller's: a stock flow
   * leaves a module's places out on purpose, and must not be told that a
   * settings switch would reveal them.
   */
  purpose?: LocationPickerPurpose;
}

/**
 * One answer to "you have nowhere to put this yet": the missing storage is
 * named and created in place, so the task the reader started survives.
 */
export function StorageRequired({
  variant = "screen",
  onCreated,
  purpose = "general",
}: StorageRequiredProps) {
  const { t } = useTranslation(["locations", "common"]);
  const navigate = useNavigate();
  const [sheetOpen, setSheetOpen] = useState(false);
  // The reason comes from the hook the pickers use, with the picker's own
  // purpose, so it costs no request and a row the picker never offers (a
  // virtual counterpart, an archived shelf) is not taken for one the policy
  // hides.
  //
  // In the hidden case screen and banner withhold the create action, because
  // offering "the first one" over live locations makes duplicates. Field keeps
  // it, next to the named cause.
  const { emptyReason } = useLocationOffer({ purpose });
  const hasHidden = emptyReason === "module-data-hidden";

  const openSheet = () => setSheetOpen(true);
  // The hash lands on the module-data switch itself; SettingsGeneralSection
  // scrolls to it.
  const openSettings = () => navigate("/settings#module-data");

  return (
    <>
      {variant === "field" ? (
        // A compact note under the picker, never in place of the form. The
        // hidden case keeps the create action: the reader came to save a
        // record, and the message says that other locations exist.
        <div className="rounded-lg bg-amber-100 px-3 py-2 text-on-warning">
          <p className="flex items-start gap-2 text-xs font-medium">
            {hasHidden ? (
              <EyeOff size={14} className="shrink-0 mt-0.5" />
            ) : (
              <MapPin size={14} className="shrink-0 mt-0.5" />
            )}
            <span>
              {hasHidden
                ? t("locations:hidden.fieldHint")
                : t("locations:required.title")}
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <Button size="sm" onClick={openSheet} leftIcon={<Plus size={14} />}>
              {t("locations:required.action")}
            </Button>
            {hasHidden && (
              <Button size="sm" variant="ghost" onClick={openSettings}>
                {t("locations:hidden.openSettings")}
              </Button>
            )}
          </div>
        </div>
      ) : hasHidden ? (
        variant === "screen" ? (
          <EmptyState
            icon={EyeOff}
            title={t("locations:hidden.title")}
            description={t("locations:hidden.description")}
            primaryAction={
              <EmptyStateAction
                label={t("locations:hidden.openSettings")}
                onClick={openSettings}
                leftIcon={Settings}
              />
            }
          />
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-amber-100 px-4 py-3 text-on-warning">
            <p className="flex items-center gap-2 text-sm font-medium">
              <EyeOff size={16} className="shrink-0" />
              {t("locations:hidden.title")}
            </p>
            <Button size="sm" onClick={openSettings} className="shrink-0">
              {t("locations:hidden.openSettings")}
            </Button>
          </div>
        )
      ) : variant === "screen" ? (
        <EmptyState
          icon={MapPin}
          title={t("locations:required.title")}
          description={t("locations:required.description")}
          primaryAction={
            <EmptyStateAction
              label={t("locations:required.action")}
              onClick={openSheet}
              leftIcon={Plus}
            />
          }
        />
      ) : (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-amber-100 px-4 py-3 text-on-warning">
          <p className="flex items-center gap-2 text-sm font-medium">
            <MapPin size={16} className="shrink-0" />
            {t("locations:required.title")}
          </p>
          <Button size="sm" onClick={openSheet} className="shrink-0">
            {t("locations:required.action")}
          </Button>
        </div>
      )}

      <NewLocationSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        onCreated={onCreated}
      />
    </>
  );
}
