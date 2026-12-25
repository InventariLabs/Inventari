import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { FilterChip } from "@/components/ui/ListControlBar";
import {
  NativeSelect,
  ScrollRow,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/module-sdk";

/**
 * How far a phone's count has got, on one line. Lines whose changes wait to be
 * saved, and products found outside the list, add a second one.
 */
export function StockTakeProgressLine({
  countedCount,
  totalCount,
  progress,
  surplusCount,
  unsavedCount,
}: {
  countedCount: number;
  totalCount: number;
  progress: number;
  surplusCount: number;
  unsavedCount: number;
}) {
  const { t } = useTranslation(["stock_takes"]);
  return (
    <div className="space-y-1 text-sm text-on-secondary">
      <div className="flex items-center gap-3">
        <span className="shrink-0">{t("progress.counted")}</span>
        <div
          aria-hidden="true"
          className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-inset"
        >
          <div
            className={`h-full rounded-full transition-all ${progress === 100 ? "bg-accent-500" : "bg-primary-500"}`}
            style={{ width: `${progress}%` }}
          />
        </div>
        <span className="shrink-0 tabular-nums">
          {t("progress.countedShort", {
            counted: countedCount,
            total: totalCount,
          })}
        </span>
      </div>
      {(unsavedCount > 0 || surplusCount > 0) && (
        <p className="text-xs">
          {[
            unsavedCount > 0 && t("progress.unsaved", { count: unsavedCount }),
            surplusCount > 0 && t("surplusCount", { count: surplusCount }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
    </div>
  );
}

/**
 * The two chips over a phone's rows. The level of the place is asked for in a
 * sheet the page's menu opens; one that is chosen stands here as a chip, which
 * a tap takes off.
 */
export function StockTakePhoneFilters({
  showDiscrepancies,
  onShowDiscrepancies,
  totalCount,
  discrepanciesCount,
  locationLevels,
  locationLevelFilter,
  onLocationLevelFilterChange,
  levelSheetOpen,
  onLevelSheetClose,
}: {
  showDiscrepancies: boolean;
  onShowDiscrepancies: (on: boolean) => void;
  totalCount: number;
  discrepanciesCount: number;
  locationLevels: string[];
  locationLevelFilter: string;
  onLocationLevelFilterChange: (level: string) => void;
  levelSheetOpen: boolean;
  onLevelSheetClose: () => void;
}) {
  const { t } = useTranslation(["stock_takes", "common"]);
  const levelTitle = t("filters.locationLevel");
  const chips = [
    {
      key: "all",
      label: `${t("filters.all")} ${totalCount}`,
      active: !showDiscrepancies,
      onToggle: () => onShowDiscrepancies(false),
    },
    {
      key: "discrepancies",
      label: `${t("filters.discrepancies")} ${discrepanciesCount}`,
      active: showDiscrepancies,
      onToggle: () => onShowDiscrepancies(true),
    },
    ...(locationLevelFilter
      ? [
          {
            key: "location-level",
            label: `${levelTitle}: ${locationLevelFilter}`,
            active: true,
            onToggle: () => onLocationLevelFilterChange(""),
          },
        ]
      : []),
  ];
  return (
    <>
      <ScrollRow className="flex items-center gap-2">
        {chips.map((chip) => (
          <FilterChip key={chip.key} filter={chip} />
        ))}
      </ScrollRow>
      <Sheet
        open={levelSheetOpen}
        onClose={onLevelSheetClose}
        aria-label={levelTitle}
      >
        <SheetHeader title={levelTitle} onClose={onLevelSheetClose} />
        <SheetBody className="p-5">
          <NativeSelect
            aria-label={levelTitle}
            value={locationLevelFilter}
            onChange={(e) => onLocationLevelFilterChange(e.target.value)}
          >
            <option value="">{t("filters.allLevels")}</option>
            {locationLevels.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </NativeSelect>
        </SheetBody>
        <SheetFooter>
          <SheetActions>
            <Button type="button" onClick={onLevelSheetClose}>
              {t("common:phoneList.show")}
            </Button>
          </SheetActions>
        </SheetFooter>
      </Sheet>
    </>
  );
}
