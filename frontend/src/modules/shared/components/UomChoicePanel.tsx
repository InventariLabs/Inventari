import React, { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import type { Uom } from "@/types";
import { unitLabel } from "@/lib/i18nHelpers";

// ── Chip ─────────────────────────────────────────────────────────────────────
const UomChip: React.FC<{
  uom: Uom;
  selected: boolean;
  onClick: () => void;
  tName: string;
  tSymbol: string;
}> = ({ selected, onClick, tName, tSymbol }) => (
  <Button
    size="content"
    type="button"
    variant="ghost"
    onClick={onClick}
    className={cn(
      "relative flex-col gap-0.5 select-none rounded-xl border active:scale-95",
      "py-2 px-0.5 w-full min-h-record-row md:min-h-[3.25rem]",
      selected
        ? "border-primary-500 bg-primary-50 text-primary-700 shadow-sm shadow-primary-100"
        : "border-border bg-surface-card text-on-secondary hover:border-border hover:bg-surface",
    )}
  >
    {selected && (
      <span className="absolute top-0.5 right-1">
        <Check size={9} strokeWidth={3} className="text-primary-500" />
      </span>
    )}
    <span className="text-sm font-semibold leading-none">{tSymbol}</span>
    {/* Wrapped, never truncated: "Kilogr…" and "Opako…" named no unit. */}
    <span className="text-[10px] leading-tight text-on-secondary w-full text-center break-words">
      {tName}
    </span>
  </Button>
);

// ── Helper: render a flat 4-column grid of chips ──────────────────────────
const ChipGrid: React.FC<{
  uoms: Uom[];
  value: string | null;
  onSelect: (uom: Uom) => void;
}> = ({ uoms, value, onSelect }) => {
  const { t } = useTranslation(["items"]);
  return (
    <div className="grid grid-cols-4 gap-2">
      {uoms.map((uom) => (
        <UomChip
          key={uom.id}
          uom={uom}
          selected={uom.id === value}
          onClick={() => onSelect(uom)}
          tName={t(`items:uomNames.${uom.name}`, { defaultValue: uom.name })}
          tSymbol={unitLabel(t, uom.symbol)}
        />
      ))}
    </div>
  );
};

/**
 * The units on offer, the same in the modal sheet and the inline popover: the
 * recently used, the common ones, and the rare ones behind a toggle.
 */
export function UomChoicePanel({
  hint,
  recent,
  common,
  rare,
  value,
  onSelect,
}: {
  /** Why the list is narrowed, when it is. */
  hint?: string;
  recent: Uom[];
  common: Uom[];
  rare: Uom[];
  value: string | null;
  onSelect: (uom: Uom) => void;
}) {
  const { t } = useTranslation(["items", "common"]);
  const [showMore, setShowMore] = useState(false);

  return (
    <>
      {/* In the panel, beside the choices it explains: under a closed picker it
          would repeat beneath every ingredient row. */}
      {hint && (
        <p className="text-xs text-on-muted" data-testid="uom-convertible-hint">
          {hint}
        </p>
      )}

      {/* Recently used */}
      {recent.length > 0 && (
        <div>
          <p className="text-xs font-medium text-on-muted mb-2">
            {t("items:uom.recentlyUsed", {
              defaultValue: "Recently used",
            })}
          </p>
          <ChipGrid uoms={recent} value={value} onSelect={onSelect} />
        </div>
      )}

      {/* All common units – single flat 4-col grid, no category headers */}
      <ChipGrid uoms={common} value={value} onSelect={onSelect} />

      {/* More options toggle */}
      {rare.length > 0 && (
        <Button
          size="content"
          type="button"
          variant="ghost"
          onClick={() => setShowMore((v) => !v)}
          className="w-full justify-center gap-1.5 py-1.5 border border-dashed border-border text-xs font-medium text-on-muted hover:text-on-secondary hover:border-border"
        >
          <ChevronDown
            size={13}
            className={cn("transition-transform", showMore && "rotate-180")}
          />
          {showMore
            ? t("common:actions.lessOptions", {
                defaultValue: "Fewer options",
              })
            : t("common:actions.moreOptions")}
        </Button>
      )}

      {/* Rare / imperial units */}
      {showMore && rare.length > 0 && (
        <div className="animate-in fade-in slide-in-from-top-2 duration-200">
          <ChipGrid uoms={rare} value={value} onSelect={onSelect} />
        </div>
      )}
    </>
  );
}
