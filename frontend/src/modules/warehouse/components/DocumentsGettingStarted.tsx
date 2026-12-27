import { FileCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { GettingStarted } from "@/components/ui/GettingStarted";

/** What the register shows before the first document exists. */
export function DocumentsGettingStarted({
  onCreateFirst,
  receiptLabel,
}: {
  onCreateFirst: () => void;
  /**
   * The organization's own label for a receipt (PZ, IN, …), the one its numbers
   * use.
   */
  receiptLabel?: string | null;
}) {
  const { t } = useTranslation("warehouse");
  // The organization's label, then the language's short code. Where the short
  // name equals the whole name (most languages) there is no bracket, as it
  // would repeat the word.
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
