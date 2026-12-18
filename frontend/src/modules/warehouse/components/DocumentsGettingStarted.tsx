import { FileCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { GettingStarted } from "@/components/ui/GettingStarted";

/** What the register shows before the first document exists. */
export function DocumentsGettingStarted({
  onCreateFirst,
  receiptLabel,
}: {
  onCreateFirst: () => void;
  /** The organization's own label for a receipt (PZ, IN, …), the one its
   *  numbers use. Without one, the language's short code stands in — and a
   *  language whose short name is the whole name gets the step without a
   *  bracket, rather than "receipt (Receipt)". */
  receiptLabel?: string | null;
}) {
  const { t } = useTranslation("warehouse");
  // The same order the register uses: the organization's label, then the
  // language's short code. Polish keeps the paperwork code ("PZ") in both
  // keys; English, German, French, Spanish and Portuguese name the type in
  // both, and a bracket there would only repeat the word.
  const ownLabel = receiptLabel?.trim();
  const receiptCode =
    ownLabel ||
    (t("typesShort.IN") !== t("types.IN") ? t("typesShort.IN") : null);

  return (
    <GettingStarted
      moduleName="warehouse"
      icon={FileCheck}
      description={t("gettingStarted.description")}
      steps={[
        {
          title: t("gettingStarted.step1.title"),
          description: receiptCode
            ? t("gettingStarted.step1.description", { code: receiptCode })
            : t("gettingStarted.step1.descriptionWithoutCode"),
          ctaLabel: t("gettingStarted.step1.cta"),
          onCta: onCreateFirst,
        },
        {
          title: t("gettingStarted.step2.title"),
          description: t("gettingStarted.step2.description"),
        },
        {
          title: t("gettingStarted.step3.title"),
          description: t("gettingStarted.step3.description"),
        },
      ]}
    />
  );
}
