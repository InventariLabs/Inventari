import { useTranslation } from "react-i18next";
import { MapPin } from "lucide-react";
import { InlineQueryError } from "@/components/ui/QueryResult";
import {
  formatQuantityLocalized,
  LineRow,
  RecordFrame,
  TypedSlot,
} from "@/module-sdk";
import { formatDecimalQty, formatMoney } from "@/utils/formatters";
import { usePartnerStock } from "@/modules/partners/hooks/usePartners";

interface PartnerGoodsSectionProps {
  partnerId: string;
  partnerName: string;
  /** Drawn as a frame of rows, on the partner's page on a phone. */
  asFrame?: boolean;
}

/**
 * The goods that stand at the partner's places — a café selling the jars, a
 * gallery, a client's site. They are still the organization's stock, so each
 * product shows its quantity and its value at the organization's cost. A
 * partner with no place shows nothing here; one module or another may add
 * below it what sold and how to settle it (`partner_goods_extra`).
 */
export function PartnerGoodsSection({
  partnerId,
  partnerName,
  asFrame = false,
}: PartnerGoodsSectionProps) {
  const { t, i18n } = useTranslation(["partners", "common"]);
  const lang = i18n.language?.substring(0, 2) ?? "en";
  const stock = usePartnerStock(partnerId);

  if (stock.isError) {
    return (
      <div className="mt-3.5 md:mt-5">
        <InlineQueryError
          error={stock.error}
          onRetry={() => void stock.refetch()}
        />
      </div>
    );
  }
  const data = stock.data;
  if (!data || data.places.length === 0) return null;

  const money = (value: string | null | undefined) =>
    value == null ? "—" : formatMoney(value, data.currency ?? undefined, lang);

  const places = data.places
    .map((place) => place.full_path ?? place.name)
    .join(", ");
  const extra = (
    <TypedSlot
      name="partner_goods_extra"
      data={{
        partnerId,
        partnerName,
        places: data.places.map((place) => ({
          id: place.id,
          name: place.name,
          fullPath: place.full_path ?? null,
        })),
      }}
    />
  );

  if (asFrame) {
    return (
      <RecordFrame
        title={t("partners:goods.title")}
        data-testid="partner-goods"
      >
        <p className="py-3 text-sm text-on-secondary [overflow-wrap:anywhere]">
          {places}
        </p>
        {data.lines.length === 0 ? (
          <p className="py-3 text-sm text-on-muted">
            {t("partners:goods.empty")}
          </p>
        ) : (
          <>
            {data.lines.map((line) => (
              <LineRow
                key={line.product_template_id}
                testId="partner-goods-row"
                name={line.product_name}
                amount={formatQuantityLocalized(
                  t,
                  formatDecimalQty(line.quantity),
                  line.uom_symbol,
                )}
                amountDetail={money(line.value)}
              />
            ))}
            <LineRow
              name={t("partners:goods.total")}
              amount={money(data.total_value)}
            />
          </>
        )}
        <div className="py-3 empty:hidden">{extra}</div>
      </RecordFrame>
    );
  }

  return (
    <section
      className="mt-3.5 md:mt-5 space-y-3"
      aria-labelledby="partner-goods-heading"
    >
      <h3
        id="partner-goods-heading"
        className="text-xs font-medium uppercase tracking-wide text-on-muted"
      >
        {t("partners:goods.title")}
      </h3>
      <p className="inline-flex items-start gap-1 text-sm text-on-secondary">
        <MapPin size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        {places}
      </p>
      {data.lines.length === 0 ? (
        <p className="text-sm text-on-muted">{t("partners:goods.empty")}</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-on-muted">
              <th scope="col" className="py-1.5 font-medium">
                {t("partners:goods.product")}
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                {t("partners:goods.quantity")}
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                {t("partners:goods.value")}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.lines.map((line) => (
              <tr
                key={line.product_template_id}
                className="border-b border-border last:border-0"
              >
                <td className="py-1.5 text-on">{line.product_name}</td>
                <td className="whitespace-nowrap py-1.5 pl-2 text-right tabular-nums text-on">
                  {formatQuantityLocalized(
                    t,
                    formatDecimalQty(line.quantity),
                    line.uom_symbol,
                  )}
                </td>
                <td className="py-1.5 text-right tabular-nums text-on-secondary">
                  {money(line.value)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th
                scope="row"
                colSpan={2}
                className="pt-2 text-right text-xs font-medium text-on-muted"
              >
                {t("partners:goods.total")}
              </th>
              <td className="pt-2 text-right tabular-nums font-medium text-on">
                {money(data.total_value)}
              </td>
            </tr>
          </tfoot>
        </table>
      )}
      {extra}
    </section>
  );
}
