import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { Card, useModulePageHeader } from "@/module-sdk";

const STEPS = [
  {
    id: "issue",
    titleKey: "guide.steps.issue.title",
    descriptionKey: "guide.steps.issue.body",
  },
  {
    id: "order",
    titleKey: "guide.steps.order.title",
    descriptionKey: "guide.steps.order.body",
  },
  {
    id: "confirm",
    titleKey: "guide.steps.confirm.title",
    descriptionKey: "guide.steps.confirm.body",
  },
  {
    id: "stop",
    titleKey: "guide.steps.stop.title",
    descriptionKey: "guide.steps.stop.body",
  },
] as const;
const RULES = [
  { labelKey: "guide.rules.price" },
  { labelKey: "guide.rules.reserve" },
  { labelKey: "guide.rules.link" },
  { labelKey: "guide.rules.internet" },
] as const;

export default function GuidePage() {
  const { t } = useTranslation("order_link");
  const { setHeader } = useModulePageHeader();

  useEffect(() => {
    setHeader({ title: t("guide.title"), backTo: "/order-link" });
  }, [setHeader, t]);

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <p className="m-0 text-sm text-on-secondary">{t("guide.intro")}</p>
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {STEPS.map((step, index) => (
          <li key={step.id}>
            <Card className="flex flex-col gap-1 p-4">
              <h2 className="m-0 text-sm md:text-base font-semibold">
                {index + 1}. {t(step.titleKey)}
              </h2>
              <p className="m-0 text-sm text-on-secondary">
                {t(step.descriptionKey)}
              </p>
            </Card>
          </li>
        ))}
      </ol>
      <Card className="flex flex-col gap-2 p-4">
        <h2 className="m-0 text-sm md:text-base font-semibold">
          {t("guide.rulesTitle")}
        </h2>
        <ul className="m-0 flex flex-col gap-1 pl-5 text-sm text-on-secondary">
          {RULES.map((rule) => (
            <li key={rule.labelKey}>{t(rule.labelKey)}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
