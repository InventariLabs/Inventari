import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useMediaQuery } from "@/module-sdk";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { readableQty } from "@/modules/maker/lib/readableQty";
import type { ShortageEntry } from "@/modules/maker/types/maker";

interface ShortageModalProps {
  open: boolean;
  variant: "warning" | "danger";
  shortages: ShortageEntry[];
  /** When true, shows a confirm button (WARN flow). When false, only close (BLOCK). */
  canConfirm: boolean;
  /** Overrides for the default title/hint (e.g. complete-time shortage). */
  title?: string;
  hint?: string;
  onConfirm?: () => void;
  onCancel: () => void;
  /** A way out offered inside the dialog, under the list (ordering what is missing). */
  action?: ReactNode;
}

export function ShortageModal({
  open,
  variant,
  shortages,
  canConfirm,
  title,
  hint,
  onConfirm,
  onCancel,
  action,
}: ShortageModalProps) {
  const { t } = useTranslation("maker");
  // A phone gives the four columns less width than the modal's own padding:
  // there each ingredient becomes a card, its figures labelled underneath,
  // so the missing amount — the answer this dialog exists to give — stays
  // on the screen instead of behind a sideways scroll.
  const isPhone = useMediaQuery("(max-width: 639px)");
  // Read as the run's list of ingredients reads: a small amount in the
  // finer unit.
  const amount = (qty: string, unit: string | null | undefined) => {
    const shown = readableQty(qty, unit);
    return formatQuantityLocalized(t, shown.qty, shown.symbol);
  };
  // No quantity is missing when every row is a unit the stock cannot be
  // compared with: the line's unit is what has to be fixed, so the dialog
  // says that instead of asking for a restock.
  const unitMismatchOnly =
    shortages.length > 0 && shortages.every((s) => s.shortage === null);

  return (
    <ConfirmDialog
      open={open}
      variant={variant}
      title={
        unitMismatchOnly
          ? t("availability.unitMismatchTitle")
          : (title ??
            (variant === "danger"
              ? t("availability.blocked")
              : t("availability.warnTitle")))
      }
      message={
        unitMismatchOnly
          ? t("availability.unitMismatchHint")
          : (hint ??
            (variant === "danger"
              ? t("availability.blockedHint")
              : t("availability.warnHint")))
      }
      confirmLabel={t("availability.warnConfirm")}
      cancelLabel={t("create.cancel", { defaultValue: "Cancel" })}
      hideConfirm={!canConfirm}
      onConfirm={onConfirm ?? onCancel}
      onCancel={onCancel}
    >
      <div data-testid="shortage-list">
        <p className="text-xs font-medium uppercase tracking-wide text-on-muted pb-1">
          {t("availability.shortageList")}
        </p>
        {isPhone ? (
          <ul className="divide-y divide-border" data-testid="shortage-cards">
            {shortages.map((s) => {
              const figures = s.in_stock_unit ?? s;
              return (
                <li
                  key={s.child_template_id}
                  className="py-2 first:pt-1 last:pb-1"
                  data-testid="shortage-card"
                >
                  <div className="min-w-0 break-words text-sm font-medium text-on">
                    {s.child_template_name ?? s.child_template_id}
                    {s.convertible === false && (
                      <span className="block text-xs font-normal text-on-warning">
                        {t("availability.notConvertible")}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 grid grid-cols-3 gap-x-3 text-sm">
                    <div className="min-w-0">
                      <div className="text-[10px] font-medium uppercase tracking-widest text-on-muted">
                        {t("availability.needed")}
                      </div>
                      <div className="break-words text-on-secondary tabular-nums">
                        {amount(figures.needed, figures.uom_symbol)}
                      </div>
                    </div>
                    <div className="min-w-0">
                      {/* The stock reading carries the unit it was counted in —
                          litres must never be labelled as the line's unit. */}
                      <div className="text-[10px] font-medium uppercase tracking-widest text-on-muted">
                        {t("availability.available")}
                      </div>
                      <div className="break-words text-on-secondary tabular-nums">
                        {amount(
                          figures.available,
                          s.convertible === false
                            ? s.available_uom_symbol
                            : figures.uom_symbol,
                        )}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] font-medium uppercase tracking-widest text-on-muted">
                        {t("availability.short")}
                      </div>
                      <div
                        data-testid="shortage-card-missing"
                        className={
                          figures.shortage === null
                            ? "break-words font-normal text-on-muted"
                            : "break-words font-semibold text-on-danger tabular-nums"
                        }
                      >
                        {figures.shortage === null
                          ? t("availability.shortUnknown")
                          : amount(figures.shortage, figures.uom_symbol)}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-on-muted border-b border-border">
                  <th className="py-2 pr-3">{t("availability.ingredient")}</th>
                  <th className="py-2 px-3 text-right">
                    {t("availability.needed")}
                  </th>
                  <th className="py-2 px-3 text-right">
                    {t("availability.available")}
                  </th>
                  <th className="py-2 pl-3 text-right">
                    {t("availability.short")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {shortages.map((s) => {
                  const figures = s.in_stock_unit ?? s;
                  return (
                    <tr
                      key={s.child_template_id}
                      className="border-b border-border/50"
                    >
                      <td className="py-2 pr-3 text-on">
                        {s.child_template_name ?? s.child_template_id}
                        {s.convertible === false && (
                          <span className="block text-xs text-on-warning">
                            {t("availability.notConvertible")}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right text-on-secondary">
                        {amount(figures.needed, figures.uom_symbol)}
                      </td>
                      <td className="py-2 px-3 text-right text-on-secondary">
                        {/* The stock reading carries the unit it was counted in —
                            litres must never be labelled as the line's unit. */}
                        {amount(
                          figures.available,
                          s.convertible === false
                            ? s.available_uom_symbol
                            : figures.uom_symbol,
                        )}
                      </td>
                      <td className="py-2 pl-3 text-right font-semibold text-on-danger">
                        {figures.shortage === null ? (
                          <span className="font-normal text-on-muted">
                            {t("availability.shortUnknown")}
                          </span>
                        ) : (
                          amount(figures.shortage, figures.uom_symbol)
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {action}
    </ConfirmDialog>
  );
}
