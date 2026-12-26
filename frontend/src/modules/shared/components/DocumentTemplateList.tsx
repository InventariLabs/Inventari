import { useTranslation } from "react-i18next";
import { PHONE_QUERY, useMediaQuery } from "@/module-sdk";
import type { DocumentTemplate } from "@/modules/shared/lib/templates";
import { PhoneSearchList } from "./PhoneSearchList";
import { TemplateCard, type TemplateCardProps } from "./TemplateCard";
import { TemplatePhoneRow } from "./TemplatePhoneRow";

/** A module's document templates: cards, or searched rows on a phone. */
export function DocumentTemplateList({
  templates,
  cardProps,
}: {
  templates: DocumentTemplate[];
  cardProps: Omit<TemplateCardProps, "template">;
}) {
  const { t } = useTranslation("common");
  const isPhone = useMediaQuery(PHONE_QUERY);

  if (!isPhone) {
    return (
      <div className="space-y-2">
        {templates.map((tpl) => (
          <TemplateCard key={tpl.id} template={tpl} {...cardProps} />
        ))}
      </div>
    );
  }
  return (
    <PhoneSearchList
      records={templates}
      words={(tpl) => [tpl.name]}
      summary={(count) => t("templates.count", { count })}
      sortLabel={t("phoneList.newest")}
    >
      {(tpl) => <TemplatePhoneRow key={tpl.id} template={tpl} {...cardProps} />}
    </PhoneSearchList>
  );
}
