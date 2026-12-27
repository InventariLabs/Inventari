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
 * Whether a product is asked how long it keeps. The question goes with the
 * expiry date, stays for one filed under no category, and a number the product
 * keeps or is being given is never hidden from the person who could correct it.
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
  /** The product is the shared catalogue's: how long it keeps is not this
   *  organization's to change, so the numbers are shown, not offered. */
  sharedProduct?: boolean;
  /** Whether the form offers the product an expiry date. */
  expiryOffered: boolean;
  stored?: StoredShelfLife;
}

/**
 * How long the product keeps: sealed, once opened and frozen, in days.
 *
 * The numbers are the product's, saved with the card's other fields. Each
 * one proposes a date where a record of the product is added or received,
 * opened, or put in a freezer; an empty one proposes nothing.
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
