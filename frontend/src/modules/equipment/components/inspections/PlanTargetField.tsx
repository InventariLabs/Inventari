import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { SearchableCombobox } from "@/module-sdk";
import { useDebounce } from "@/module-sdk";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import { queryKeys } from "@/hooks/queries/keys";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";
import { equipmentAssetsApi } from "@/modules/equipment/api/equipment_assets";
import {
  getCategoryLabel,
  sortByCategoryLabel,
} from "@/modules/equipment/components/assetUtils";

export interface PlanTarget {
  kind: "category" | "item";
  categoryId: string;
  item: { id: string; name: string } | null;
}

/** The assets of a category a plan would give a term to. */
function CategoryCount({ categoryId }: { categoryId: string }) {
  const { t } = useTranslation("equipment");
  const params = { category_id: categoryId, hide_retired: true, limit: 1 };
  const { data } = useModuleQuery("equipment", {
    queryKey: queryKeys.equipment.assets.list(params),
    queryFn: () => equipmentAssetsApi.listAssets(params),
  });
  if (!data) return null;
  return (
    <p className="text-xs text-on-muted">
      {t("inspections.category_count", { count: data.total })}
    </p>
  );
}

function CategorySelect({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (id: string) => void;
  error?: string;
}) {
  const { t, i18n } = useTranslation("equipment");
  const categories = useAllCategories();
  if (categories.error) {
    return (
      <InlineQueryError
        error={categories.error}
        onRetry={() => void categories.refetch()}
      />
    );
  }
  return (
    <>
      <NativeSelect
        value={value}
        aria-label={t("inspections.category")}
        error={error}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{t("inspections.choose_category")}</option>
        {sortByCategoryLabel(t, categories.data ?? [], i18n.language)
          .filter((c) => c.context_tag === "equipment")
          .map((c) => (
            <option key={c.id} value={c.id}>
              {getCategoryLabel(t, { code: c.code, name: c.name })}
            </option>
          ))}
      </NativeSelect>
      {value && <CategoryCount categoryId={value} />}
    </>
  );
}

/** One asset, searched on the server: the register is too long to load whole. */
function AssetPicker({
  value,
  onChange,
  error,
}: {
  value: PlanTarget["item"];
  onChange: (item: PlanTarget["item"]) => void;
  error?: string;
}) {
  const { t } = useTranslation("equipment");
  const [typed, setTyped] = useState("");
  const search = useDebounce(typed.trim(), 250);
  const params = { search: search || undefined, limit: 20 };
  const assets = useModuleQuery("equipment", {
    queryKey: queryKeys.equipment.assets.list(params),
    queryFn: () => equipmentAssetsApi.listAssets(params),
  });
  const found = (assets.data?.items ?? []).map((asset) => ({
    id: asset.id,
    name: asset.name,
    path: asset.serial_number ?? undefined,
  }));
  // The chosen asset keeps its name in the field whatever is searched next.
  const options =
    value && !found.some((option) => option.id === value.id)
      ? [value, ...found]
      : found;

  return (
    <SearchableCombobox
      aria-label={t("inspections.asset")}
      title={t("inspections.asset")}
      placeholder={t("inspections.choose_asset")}
      options={options}
      value={value?.id ?? ""}
      onChange={(id) => {
        const picked = options.find((option) => option.id === id);
        onChange(picked ? { id: picked.id, name: picked.name } : null);
      }}
      onSearchChange={setTyped}
      loading={assets.isLoading || typed.trim() !== search}
      failure={
        assets.isError
          ? { error: assets.error, onRetry: () => void assets.refetch() }
          : null
      }
      error={error}
    />
  );
}

/** What a plan applies to: every asset of a category, or one asset. */
export function PlanTargetField({
  value,
  onChange,
  asked,
}: {
  value: PlanTarget;
  onChange: (value: PlanTarget) => void;
  /** Whether a save was tried, so that what is missing is named. */
  asked: boolean;
}) {
  const { t } = useTranslation("equipment");
  return (
    <div className="space-y-1.5">
      <ChoiceGroup
        label={t("inspections.applies_to")}
        required
        layout="pair"
        value={value.kind}
        onChange={(kind) =>
          onChange({ ...value, kind: kind as PlanTarget["kind"] })
        }
        options={[
          { id: "category", label: t("inspections.category") },
          { id: "item", label: t("inspections.one_asset") },
        ]}
      />
      {value.kind === "category" ? (
        <CategorySelect
          value={value.categoryId}
          onChange={(categoryId) => onChange({ ...value, categoryId })}
          error={
            asked && !value.categoryId
              ? t("inspections.category_required")
              : undefined
          }
        />
      ) : (
        <AssetPicker
          value={value.item}
          onChange={(item) => onChange({ ...value, item })}
          error={
            asked && !value.item ? t("inspections.asset_required") : undefined
          }
        />
      )}
    </div>
  );
}
