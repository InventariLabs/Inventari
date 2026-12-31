import { useTranslation } from "react-i18next";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { UomSelect } from "@/modules/shared/components/UomSelect";

/** A recipe line while it is being edited, as typed. */
export interface LineEdit {
  lineId: string;
  qty: string;
  yieldLoss: string;
  /** Empty string = keep the line's current unit (legacy line without uom_id). */
  uomId: string;
  /** The class the line stands for; empty takes it out of its class. */
  group: string;
}

interface LineEditFieldsProps {
  value: LineEdit;
  onChange: (value: LineEdit) => void;
  /** The product's units the line must be readable in; null offers every unit. */
  convertibleTo: string[] | null;
  /**
   * The unit the saved line is written in, offered even where the product
   * cannot be read in it, so the picker still names it.
   */
  savedUomId: string | null;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
}

/** A line's amount, unit, loss and class, with save and cancel. */
export function LineEditFields({
  value,
  onChange,
  convertibleTo,
  savedUomId,
  onSave,
  onCancel,
  saving,
}: LineEditFieldsProps) {
  const { t } = useTranslation("maker");
  return (
    <div className="flex basis-full flex-wrap items-center gap-2">
      <Input
        wrapperClassName="w-20"
        inputMode="decimal"
        value={value.qty}
        onChange={(e) => onChange({ ...value, qty: e.target.value })}
        aria-label={t("detail.line.qtyLabel")}
      />
      <div className="w-28">
        <UomSelect
          compact
          inline
          value={value.uomId || null}
          onChange={(uomId) => onChange({ ...value, uomId })}
          convertibleTo={convertibleTo}
          alsoOffer={savedUomId ? [savedUomId] : undefined}
        />
      </div>
      <Input
        wrapperClassName="w-16"
        inputMode="decimal"
        value={value.yieldLoss}
        onChange={(e) => onChange({ ...value, yieldLoss: e.target.value })}
        aria-label={t("detail.line.yieldLabel")}
      />
      <span className="text-xs text-on-muted">%</span>
      {/* Puts an existing line into a class without adding it again. */}
      <Input
        wrapperClassName="w-36"
        value={value.group}
        onChange={(e) => onChange({ ...value, group: e.target.value })}
        maxLength={60}
        placeholder={t("composition.classPlaceholder")}
        aria-label={t("composition.classLabel")}
      />
      <Button
        size="icon"
        variant="ghost"
        onClick={onSave}
        disabled={saving}
        aria-label={t("common:actions.save")}
      >
        <Check size={16} className="text-accent-600" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        onClick={onCancel}
        aria-label={t("common:actions.cancel")}
      >
        <X size={16} />
      </Button>
    </div>
  );
}
