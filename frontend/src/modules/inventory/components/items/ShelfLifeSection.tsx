import { useTranslation } from "react-i18next";
import { Timer } from "lucide-react";
import { Input } from "@/components/ui/Input";
import type { ItemFormData } from "@/modules/inventory/hooks/useItemForm";

/** The card's three numbers, in the order the goods live them. */
const FIELDS = [
  { name: "shelf_life_days", label: "shelfLife.sealed" },
  { name: "opened_shelf_life_days", label: "shelfLife.opened" },
  { name: "frozen_shelf_life_days", label: "shelfLife.frozen" },
] as const;

interface ShelfLifeSectionProps {
  formData: ItemFormData;
  onInputChange: (name: string, value: unknown) => void;
  /** The product is the shared catalogue's: how long it keeps is not this
   *  organization's to change, so the numbers are shown, not offered. */
  sharedProduct?: boolean;
  /** Whether the form offers the product an expiry date. */
  expiryOffered: boolean;
  /** The numbers the product already keeps. */
  stored?: Partial<
    Record<(typeof FIELDS)[number]["name"], number | null>
  > | null;
}

/**
 * How long the product keeps: sealed, once opened and frozen, in days.
 *
 * The numbers are the product's, saved with the card's other fields. Each
 * one proposes a date where a record of the product is added or received,
 * opened, or put in a freezer; an empty one proposes nothing.
 *
 * The section goes with the expiry date. It stays for a product that keeps or
 * is being given a number, which is never hidden from the person who could
 * correct it, and for one filed under no category.
 */
export function ShelfLifeSection({
  formData,
  onInputChange,
  sharedProduct = false,
  expiryOffered,
  stored,
}: ShelfLifeSectionProps) {
  const { t } = useTranslation("items");
  const hasNumber = FIELDS.some(
    ({ name }) => stored?.[name] != null || Boolean(formData[name]),
  );
  if (!expiryOffered && formData.category_id && !hasNumber) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 border-b pb-2">
        <Timer size={14} className="text-on-muted" />
        <h3 className="text-[10px] font-medium uppercase tracking-wider text-on-secondary">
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
