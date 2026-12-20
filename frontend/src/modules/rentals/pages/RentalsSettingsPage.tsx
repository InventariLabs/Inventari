import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { ReadOnlyNotice, useCanWrite, useModulePageHeader } from "@/module-sdk";

import { BufferRulesSection } from "../components/BufferRulesSection";
import { RentalsTabs } from "../components/RentalsTabs";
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
  const optionsFailed = models.isError || categories.isError;

  useEffect(() => {
    setHeader({ beforeHeader: <RentalsTabs />, title: t("title") });
  }, [setHeader, t]);

  return (
    <div className="flex flex-col gap-5">
      <ReadOnlyNotice module="rentals" />
      {optionsFailed ? (
        <p
          role="alert"
          className="m-0 rounded-lg bg-red-50 p-3 text-sm text-on-danger"
        >
          {t("errors.loadChoices")}
        </p>
      ) : null}
      <BufferRulesSection
        rules={rules.data}
        models={models.data ?? []}
        categories={categories.data ?? []}
        canWrite={canWrite}
        onSave={(data, onSaved) => setRule.mutate(data, { onSuccess: onSaved })}
      />
    </div>
  );
}
