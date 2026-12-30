import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Badge, PhoneList, PhoneListRow, unitLabel } from "@/module-sdk";

import type { PriceLine } from "../api/sales";
import { useUnitMoney } from "../lib/money";
import {
  costText,
  marginText,
  taxRateText,
  type PriceListProps,
} from "../lib/priceLines";
import { PriceSource } from "./OrderStateBadge";
import { PriceCell } from "./PriceCell";

/** The prices on a phone: a product a row, with its price at the end of it. */
export function PriceRows({ lines, ...props }: PriceListProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <PhoneList>
      {lines.map((line) => (
        <PriceRow
          key={line.product_template_id}
          line={line}
          open={openId === line.product_template_id}
          onToggle={() =>
            setOpenId((current) =>
              current === line.product_template_id
                ? null
                : line.product_template_id,
            )
          }
          {...props}
        />
      ))}
    </PhoneList>
  );
}

function PriceRow({
  line,
  open,
  onToggle,
  currency,
  scope,
  partnerId,
  withMargin,
  editable,
}: Omit<PriceListProps, "lines"> & {
  line: PriceLine;
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation("sales");
  const money = useUnitMoney();
  const problemId = useId();
  const [problem, setProblem] = useState<string | null>(null);
  const unit = line.unit && unitLabel(t, line.unit);
  const quiet = [
    unit && t("prices.perUnit", { unit }),
    withMargin &&
      t("prices.costOf", { cost: costText(t, money, line, currency) }),
    withMargin &&
      line.margin_percent &&
      t("prices.marginOf", { percent: marginText(line) }),
  ].filter(Boolean);
  return (
    <PhoneListRow
      data-testid="price-card"
      title={line.name}
      onOpen={onToggle}
      expanded={open}
      panel={<PriceDetails line={line} />}
      footer={
        problem && (
          <p id={problemId} className="text-xs font-medium text-on-danger">
            {problem}
          </p>
        )
      }
      action={
        editable ? (
          <PriceCell
            line={line}
            currency={currency}
            scope={scope}
            partnerId={partnerId}
            className="w-28"
            bare
            placeholder={t("prices.none")}
            onProblem={setProblem}
            describedBy={problem ? problemId : undefined}
          />
        ) : (
          <span className="text-sm md:text-base font-medium tabular-nums text-on">
            {money(line.price, currency)}
          </span>
        )
      }
    >
      <p className="break-words text-xs tabular-nums text-on-secondary">
        {quiet.join(" · ")}
      </p>
    </PhoneListRow>
  );
}

/** What the table has columns for and a phone's row does not. */
function PriceDetails({ line }: { line: PriceLine }) {
  const { t } = useTranslation("sales");
  return (
    <dl className="grid grid-cols-2 gap-x-4 text-sm">
      <div>
        <dt className="text-xs text-on-muted">{t("prices.vat")}</dt>
        <dd className="tabular-nums text-on">{taxRateText(line)}</dd>
      </div>
      <div>
        <dt className="text-xs text-on-muted">{t("prices.source")}</dt>
        <dd className="text-on">
          {line.source ? (
            <Badge variant="outline">
              <PriceSource source={line.source} name={line.source_name} />
            </Badge>
          ) : (
            "—"
          )}
        </dd>
      </div>
    </dl>
  );
}
