import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { AddRow, LineRow, RecordFrame } from "@/module-sdk";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatMoney } from "@/utils/formatters";
import type { RecipeCostLine } from "@/modules/maker/types/maker";

interface PhoneCostLinesProps {
  lines: RecipeCostLine[];
  kindName: (line: RecipeCostLine) => string;
  total: number;
  labourCost?: string | null;
  labourMinutes?: number;
  notes: ReactNode;
  /** The id of the line being changed, null for a new one, undefined for none. */
  draftId: string | null | undefined;
  draftForm: ReactNode;
  canManage: boolean;
  onAdd: () => void;
  onEdit: (line: RecipeCostLine) => void;
  onDelete: (line: RecipeCostLine) => void;
}

/**
 * The batch's extra costs on a phone: a row each, opened for its edit and
 * delete, and the way to add one as the last row.
 */
export function PhoneCostLines({
  lines,
  kindName,
  total,
  labourCost,
  labourMinutes,
  notes,
  draftId,
  draftForm,
  canManage,
  onAdd,
  onEdit,
  onDelete,
}: PhoneCostLinesProps) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const money = (value: string | number) =>
    formatMoney(value, currency, i18n.language);
  const hasLabour = Number(labourCost) > 0;

  return (
    <RecordFrame
      title={t("detail.cost.fixedCosts")}
      aside={
        lines.length > 1 && (
          <span className="text-sm font-medium text-on tabular-nums">
            {money(total)}
          </span>
        )
      }
    >
      {hasLabour && (
        <LineRow
          testId="maker-computed-labour"
          name={t("detail.cost.labourFromSteps")}
          detail={t("detail.cost.labourTime", { minutes: labourMinutes ?? 0 })}
          amount={money(labourCost ?? 0)}
        />
      )}
      {notes}
      {lines.length === 0 && draftId === undefined && !hasLabour && (
        <p className="py-3 text-sm text-on-muted">{t("detail.cost.noFixed")}</p>
      )}
      {lines.map((line) => (
        <LineRow
          key={line.id}
          name={line.label}
          detail={kindName(line)}
          amount={money(line.amount)}
        >
          {canManage &&
            (draftId === line.id ? (
              draftForm
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onEdit(line)}
                  aria-label={t("common:a11y.editNamed", {
                    name: line.label,
                  })}
                  leftIcon={<Pencil size={14} />}
                >
                  {t("detail.edit")}
                </Button>
                <Button
                  size="sm"
                  variant="ghostDanger"
                  onClick={() => onDelete(line)}
                  aria-label={t("common:a11y.deleteNamed", {
                    name: line.label,
                  })}
                  leftIcon={<Trash2 size={14} />}
                >
                  {t("common:actions.delete")}
                </Button>
              </div>
            ))}
        </LineRow>
      ))}
      {canManage &&
        (draftId === null ? (
          <div className="py-3">{draftForm}</div>
        ) : (
          <AddRow
            label={t("detail.cost.addLine")}
            onClick={onAdd}
            testId="maker-cost-line-add"
          />
        ))}
    </RecordFrame>
  );
}
