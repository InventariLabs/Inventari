import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { Card, buttonVariants, useModulePageHeader } from "@/module-sdk";

import { SalesTabs } from "../components/SalesTabs";

const STEPS = ["prices", "offer", "confirm", "ship", "pay", "invoice"] as const;
const RULES = [
  "net",
  "waits",
  "shipped",
  "approval",
  "import",
  "link",
] as const;
const COLUMNS = [
  "customer",
  "sku",
  "barcode",
  "quantity",
  "unit_price",
  "discount_percent",
  "customer_order_number",
  "promised_date",
] as const;

export default function GuidePage() {
  const { t } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();

  useEffect(() => {
    setHeader({ title: t("title") });
  }, [setHeader, t]);

  return (
    <div className="flex flex-col gap-5">
      <SalesTabs />
      <Card className="px-4 py-4">
        <h2 className="m-0 text-xl font-semibold">{t("guide.heading")}</h2>
        <p className="mb-0 mt-2 text-sm text-on-secondary">
          {t("guide.intro")}
        </p>
      </Card>
      <ol className="m-0 flex list-none flex-col gap-4 p-0">
        {STEPS.map((step, index) => (
          <li key={step}>
            <Card className="flex gap-3 px-4 py-4">
              <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-primary-50 text-sm font-semibold text-on">
                {index + 1}
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <h2 className="m-0 text-base font-semibold">
                  {t(`guide.steps.${step}.title`)}
                </h2>
                <p className="m-0 text-sm text-on-secondary">
                  {t(`guide.steps.${step}.body`)}
                </p>
              </div>
            </Card>
          </li>
        ))}
      </ol>
      <Card className="px-4 py-4">
        <h2 className="m-0 text-base font-semibold">{t("guide.rulesTitle")}</h2>
        <ul className="mb-0 mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-on-secondary">
          {RULES.map((rule) => (
            <li key={rule}>{t(`guide.rules.${rule}`)}</li>
          ))}
        </ul>
      </Card>
      <Card className="px-4 py-4">
        <h2 className="m-0 text-base font-semibold">{t("guide.csvTitle")}</h2>
        <p className="mb-0 mt-2 text-sm text-on-secondary">
          {t("guide.csvIntro")}
        </p>
        <ul className="mb-0 mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-on-secondary">
          {COLUMNS.map((column) => (
            <li key={column}>
              <code>{column}</code> — {t(`guide.csvColumns.${column}`)}
            </li>
          ))}
        </ul>
        <p className="mb-0 mt-2 text-sm text-on-secondary">
          {t("guide.invoiceCsv")}
        </p>
      </Card>
      <div>
        <Link to="/sales" className={buttonVariants({ variant: "primary" })}>
          {t("guide.open")}
        </Link>
      </div>
    </div>
  );
}
