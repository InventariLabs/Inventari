import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import {
  PageSaveProvider,
  ReadOnlyNotice,
  SettingsSaveBar,
  useCanWrite,
  useModulePageHeader,
} from "@/module-sdk";

import { BufferRulesSection } from "../components/BufferRulesSection";
import { ChoicesFailed } from "../components/ChoicesFailed";
import { PriceListSection } from "../components/PriceListSection";
import { TermsSection } from "../components/TermsSection";
import {
  useBufferRules,
  useModels,
  useRentalCategories,
  useSetBufferRule,
} from "../hooks/useRentals";

export default function RentalsSettingsPage() {
  const { t } = useTranslation("rentals");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("rentals");
  const rules = useBufferRules();
  const models = useModels();
  const categories = useRentalCategories();
  const setRule = useSetBufferRule();
  const choicesFailed = models.isError || categories.isError;

  useEffect(() => {
    setHeader({ title: t("title") });
  }, [setHeader, t]);

  return (
    <PageSaveProvider>
      <div className="flex flex-col gap-3.5 md:gap-5">
        <ReadOnlyNotice module="rentals" />
        {choicesFailed ? (
          <ChoicesFailed choices={[models, categories]} />
        ) : null}
        <PriceListSection
          models={models.data ?? []}
          categories={categories.data ?? []}
          canWrite={canWrite}
        />
        <BufferRulesSection
          rules={rules}
          models={models.data ?? []}
          categories={categories.data ?? []}
          canWrite={canWrite}
          onSave={(data, onSaved) =>
            setRule.mutate(data, { onSuccess: onSaved })
          }
        />
        <TermsSection canWrite={canWrite} />
        <SettingsSaveBar
          guardLabel={t("title")}
          failureMessage={t("errors.generic")}
          successMessage={t("terms.saved")}
        />
      </div>
    </PageSaveProvider>
  );
}
