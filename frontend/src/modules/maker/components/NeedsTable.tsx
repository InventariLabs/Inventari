import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { useMediaQuery } from "@/module-sdk";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import { formatDate } from "@/utils/formatters";
import { heldText } from "@/modules/maker/lib/heldText";
import type { NeedRow, NeedsView } from "@/modules/maker/types/maker";

/**
 * What the planned runs of a period need, one row per ingredient.
 *
 * With purchasing off the on-order column is left out: nothing on order is not
 * the same as not knowing about orders. An ingredient with a recipe of its own
 * is marked "make": its missing part is a run to plan, not a purchase.
 *
 * A phone reads each ingredient as a card: five columns do not fit 390 px, and
 * the missing amount would be cut first.
 */
export function NeedsTable({ view }: { view: NeedsView }) {
  const { t } = useTranslation("maker");
  // A separate render branch (UI_GUIDELINES §14.1), chosen once per viewport,
  // so the desktop table stays the only markup in JSDOM.
  const isPhone = useMediaQuery("(max-width: 639px)");

  return (
    <div data-testid="maker-needs-table">
      {isPhone ? (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {view.rows.map((row) => (
            <NeedsCard
              key={row.template_id}
              row={row}
              purchasing={view.purchasing}
            />
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-on-secondary">
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("planning.needs.ingredient")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium text-right">
                  {t("planning.needs.needed")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium text-right">
                  {t("planning.needs.inStock")}
                </th>
                {view.purchasing && (
                  <th scope="col" className="px-3 py-2 font-medium text-right">
                    {t("planning.needs.onOrder")}
                  </th>
                )}
                <th scope="col" className="px-3 py-2 font-medium text-right">
                  {t("planning.needs.missing")}
                </th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <NeedsRow
                  key={row.template_id}
                  row={row}
                  purchasing={view.purchasing}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function NeedsRow({ row, purchasing }: { row: NeedRow; purchasing: boolean }) {
  const { t } = useTranslation("maker");
  const qty = (value: string | number) =>
    formatQuantityLocalized(t, value, row.uom_symbol);
  const short = Number(row.missing) > 0;
  const held = heldText(t, row);
  return (
    <tr className="border-b border-border last:border-0 align-top">
      <td className="px-3 py-2 font-medium text-on">
        {row.name}
        {row.action === "make" && (
          <Badge variant="info" className="ml-2">
            {t("planning.needs.make")}
          </Badge>
        )}
        {Number(row.planned) > 0 && (
          <div className="text-xs font-normal text-on-secondary">
            {t("planning.needs.planned", { qty: qty(row.planned) })}
          </div>
        )}
        {short && held && (
          <div className="text-xs font-normal text-on-warning">{held}</div>
        )}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{qty(row.needed)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{qty(row.in_stock)}</td>
      {purchasing && (
        <td className="px-3 py-2 text-right tabular-nums">
          {qty(row.on_order ?? 0)}
          {row.expected.map((delivery) => (
            <div
              key={`${delivery.purchase_order_id}-${delivery.expected_date}`}
              className="text-xs text-on-secondary"
            >
              {delivery.number}
              {" · "}
              {qty(delivery.quantity)}
              {" · "}
              {delivery.expected_date
                ? formatDate(delivery.expected_date)
                : t("planning.needs.noDate")}
            </div>
          ))}
        </td>
      )}
      <td
        className={`px-3 py-2 text-right tabular-nums ${
          short ? "font-medium text-on-danger" : "text-on-secondary"
        }`}
      >
        {qty(row.missing)}
      </td>
    </tr>
  );
}

function NeedsFigure({
  label,
  danger = false,
  testId,
  children,
}: {
  label: string;
  danger?: boolean;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-medium uppercase tracking-widest text-on-muted">
        {label}
      </div>
      <div
        data-testid={testId}
        className={cn(
          "break-words tabular-nums",
          danger ? "font-medium text-on-danger" : "text-on-secondary",
        )}
      >
        {children}
      </div>
    </div>
  );
}

function NeedsCard({ row, purchasing }: { row: NeedRow; purchasing: boolean }) {
  const { t } = useTranslation("maker");
  const qty = (value: string | number) =>
    formatQuantityLocalized(t, value, row.uom_symbol);
  const short = Number(row.missing) > 0;
  const held = heldText(t, row);
  return (
    <li className="p-3 space-y-1.5" data-testid="needs-card">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-on">
        <span className="min-w-0 break-words">{row.name}</span>
        {row.action === "make" && (
          <Badge variant="info">{t("planning.needs.make")}</Badge>
        )}
      </div>
      {Number(row.planned) > 0 && (
        <div className="text-xs text-on-secondary">
          {t("planning.needs.planned", { qty: qty(row.planned) })}
        </div>
      )}
      {short && held && <div className="text-xs text-on-warning">{held}</div>}
      <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <NeedsFigure label={t("planning.needs.needed")}>
          {qty(row.needed)}
        </NeedsFigure>
        <NeedsFigure label={t("planning.needs.inStock")}>
          {qty(row.in_stock)}
        </NeedsFigure>
        {purchasing && (
          <NeedsFigure label={t("planning.needs.onOrder")}>
            {qty(row.on_order ?? 0)}
            {row.expected.map((delivery) => (
              <div
                key={`${delivery.purchase_order_id}-${delivery.expected_date}`}
                className="text-xs text-on-secondary"
              >
                {delivery.number}
                {" · "}
                {qty(delivery.quantity)}
                {" · "}
                {delivery.expected_date
                  ? formatDate(delivery.expected_date)
                  : t("planning.needs.noDate")}
              </div>
            ))}
          </NeedsFigure>
        )}
        <NeedsFigure
          label={t("planning.needs.missing")}
          danger={short}
          testId="needs-card-missing"
        >
          {qty(row.missing)}
        </NeedsFigure>
      </div>
    </li>
  );
}
