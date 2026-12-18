import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/module-sdk";
import { useMoney } from "@/hooks/useMoney";
import { categoryLabel, formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { ConsumptionStats } from "../types/analytics";

type Report = ConsumptionStats["waste"];
type Product = Report["products"][number];

/** A weight or volume as the reader writes it, to the gram or millilitre. */
function useMeasure() {
  const { t } = useTranslation(["stats", "common"]);
  return (value: number, unit: "kg" | "l") =>
    formatQuantityLocalized(t, value, unit, "0.001");
}

function Total({ value, label }: { value: string; label: string }) {
  return (
    <Card className="p-4 border-border">
      <p className="text-xl font-semibold text-on leading-none mb-1">{value}</p>
      <p className="text-xs text-on-muted">{label}</p>
    </Card>
  );
}

function ProductRow({ product }: { product: Product }) {
  const { t } = useTranslation(["stats", "categories", "common"]);
  const money = useMoney();
  const measure = useMeasure();
  const amounts = product.quantities.map((q) =>
    formatQuantityLocalized(t, q.quantity, q.unit),
  );
  // A weight or volume the quantity does not already say.
  const onlyUnit =
    product.quantities.length === 1 ? product.quantities[0].unit : null;
  if (product.weight_kg !== null && onlyUnit !== "kg") {
    amounts.push(measure(product.weight_kg, "kg"));
  }
  if (product.volume_l !== null && onlyUnit !== "l") {
    amounts.push(measure(product.volume_l, "l"));
  }

  return (
    <li className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-on break-words">
          {product.name}
        </p>
        <p className="text-xs text-on-muted">
          {categoryLabel(t, product.category_code, product.category)}
        </p>
        <p className="text-sm text-on-secondary tabular-nums">
          {amounts.join(" · ")}
        </p>
      </div>
      {product.value !== null && (
        <div className="shrink-0 text-right">
          <p className="text-sm font-semibold text-on tabular-nums">
            {money(product.value)}
          </p>
          {product.partly_unpriced && (
            <p className="text-xs text-on-muted">
              {t("stats:waste.partlyPriced")}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * What was thrown away, per product: always the quantities, the weight and
 * volume where they are known, and money where somebody priced the goods.
 */
export default function WasteReport({ report }: { report: Report }) {
  const { t } = useTranslation(["stats", "common"]);
  const money = useMoney();
  const measure = useMeasure();

  if (report.product_count === 0) {
    return (
      <EmptyState
        icon={Trash2}
        title={t("stats:waste.empty")}
        description={t("stats:waste.emptyDescription")}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <Total
          value={String(report.product_count)}
          label={t("stats:waste.products")}
        />
        {report.weight_kg !== null && (
          <Total
            value={measure(report.weight_kg, "kg")}
            label={t("stats:waste.weight")}
          />
        )}
        {report.volume_l !== null && (
          <Total
            value={measure(report.volume_l, "l")}
            label={t("stats:waste.volume")}
          />
        )}
        {report.value !== null && (
          <Total value={money(report.value)} label={t("stats:waste.value")} />
        )}
      </div>

      {/* What the totals leave out, said beside them. */}
      <div className="space-y-1 text-xs text-on-muted">
        {/* About the weight and volume tiles only: the value counts an
            unweighed product, and with neither tile there is no sum. */}
        {report.unmeasured_count > 0 &&
          (report.weight_kg !== null || report.volume_l !== null) && (
            <p>
              {t("stats:waste.unmeasured", { count: report.unmeasured_count })}
            </p>
          )}
        {report.value !== null && report.unpriced_count > 0 && (
          <p>{t("stats:waste.unpriced", { count: report.unpriced_count })}</p>
        )}
      </div>

      <Card className="px-4 py-1 border-border">
        <ul className="divide-y divide-border">
          {report.products.map((product, index) => (
            // Two products may share a name, and the list is read only.
            <ProductRow key={`${index}:${product.name}`} product={product} />
          ))}
        </ul>
      </Card>

      {report.product_count > report.products.length && (
        <p className="text-xs text-on-muted">
          {t("stats:waste.truncated", {
            shown: report.products.length,
            total: report.product_count,
          })}
        </p>
      )}
    </div>
  );
}
