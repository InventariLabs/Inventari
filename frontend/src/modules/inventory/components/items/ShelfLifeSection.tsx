import { useTranslation } from "react-i18next";
import { Timer } from "lucide-react";
import { Input } from "@/components/ui/Input";
import type { ItemFormData } from "@/modules/inventory/hooks/useItemForm";
import { PHONE_FORM_SECTION_TITLE } from "@/components/ui/fieldLabel";
import { cn } from "@/lib/utils";

/** The card's three numbers, in the order the goods live them. */
const FIELDS = [
  { name: "shelf_life_days", label: "shelfLife.sealed" },
  { name: "opened_shelf_life_days", label: "shelfLife.opened" },
  { name: "frozen_shelf_life_days", label: "shelfLife.frozen" },
] as const;

/** The numbers the product already keeps. */
export type StoredShelfLife = Partial<
  Record<(typeof FIELDS)[number]["name"], number | null>
> | null;

/**
 * Whether a product is asked how long it keeps: with the expiry date, also when it has
 * no category, and always when it keeps or is being given a number, so it can be
 * corrected.
 */
export function asksShelfLife(
  formData: Partial<
    Record<"category_id" | (typeof FIELDS)[number]["name"], unknown>
  >,
  expiryOffered: boolean,
  stored: StoredShelfLife | undefined,
): boolean {
  return (
    expiryOffered ||
    !formData.category_id ||
    FIELDS.some(({ name }) => stored?.[name] != null || Boolean(formData[name]))
  );
}

interface ShelfLifeSectionProps {
  formData: ItemFormData;
  onInputChange: (name: string, value: unknown) => void;
  /** A shared catalogue product: its shelf life is shown, not offered for change. */
  sharedProduct?: boolean;
  /** Whether the form offers the product an expiry date. */
  expiryOffered: boolean;
  stored?: StoredShelfLife;
}

/**
 * How long the product keeps, in days: sealed, opened and frozen. Saved with the card,
 * each proposes a date when a record is added or received, opened or frozen; an empty
 * one proposes nothing.
 */
export function ShelfLifeSection({
  formData,
  onInputChange,
  sharedProduct = false,
  expiryOffered,
  stored,
}: ShelfLifeSectionProps) {
  const { t } = useTranslation("items");
  if (!asksShelfLife(formData, expiryOffered, stored)) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 border-b pb-2">
        <Timer size={14} className="text-on-muted" />
        <h3
          className={cn(
            "text-[10px] font-medium uppercase tracking-wider text-on-secondary",
            PHONE_FORM_SECTION_TITLE,
          )}
        >
          {t("shelfLife.title")}
        </h3>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {FIELDS.map(({ name, label }) => (
          <Input
            key={name}
            id={`shelf-life-${name}`}
            type="number"
            inputMode="numeric"
            min={1}
            max={36500}
            step={1}
            name={name}
            label={t(label)}
            suffix={t("shelfLife.days")}
            value={formData[name] ?? ""}
            onChange={(e) => onInputChange(e.target.name, e.target.value)}
            onWheel={(e) => e.currentTarget.blur()}
            disabled={sharedProduct}
          />
        ))}
      </div>
      <p className="text-xs text-on-muted">
        {sharedProduct ? t("shelfLife.sharedProduct") : t("shelfLife.hint")}
      </p>
    </div>
  );
}
