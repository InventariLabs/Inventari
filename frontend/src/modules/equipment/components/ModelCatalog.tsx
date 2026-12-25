import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ListControlBar } from "@/components/ui/ListControlBar";
import {
  PHONE_QUERY,
  PhoneList,
  PhoneListTop,
  useMediaQuery,
} from "@/module-sdk";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError } from "@/components/ui/QueryResult";
import { ModelsEmptyState, ModelGridCard } from "./ModelGridCard";
import { ModelPhoneRow } from "./ModelPhoneRow";
import { formatModelDisplayName } from "./assetUtils";
import type { EquipmentModel } from "@/modules/equipment/api/equipment";

/**
 * The models tab of the templates screen: search above the card grid, or
 * above framed rows on a phone.
 *
 * Search matches what a reader goes on: the label the card shows — the
 * brand glued on where the name lacks it — before the stored name and
 * brand. The catalogue has no server-side search and grows with every
 * import, so the bar is the one way to find anything in it.
 */
export function ModelCatalog({
  models,
  isLoading,
  isError,
  error,
  onRetry,
  onEdit,
  onClone,
  onDelete,
  readOnly,
  isClonePending,
  isDeletePending,
}: {
  models: EquipmentModel[];
  isLoading: boolean;
  isError: boolean;
  /** The rejected read, so a refusal is not offered a retry. */
  error: unknown;
  onRetry: () => void;
  onEdit: (m: EquipmentModel) => void;
  onClone: (m: EquipmentModel) => void;
  onDelete: (m: EquipmentModel) => void;
  readOnly: boolean;
  isClonePending: boolean;
  isDeletePending: boolean;
}) {
  const { t } = useTranslation(["equipment", "common"]);
  const [search, setSearch] = useState("");

  const isPhone = useMediaQuery(PHONE_QUERY);

  const needle = search.trim().toLowerCase();
  const shown = needle
    ? models.filter((m) =>
        [formatModelDisplayName(m), m.name, m.brand].some((field) =>
          field?.toLowerCase().includes(needle),
        ),
      )
    : models;

  if (isError) return <QueryError error={error} onRetry={onRetry} />;
  if (isLoading) return <LoadingSpinner />;
  if (models.length === 0) return <ModelsEmptyState />;

  const searchField = {
    value: search,
    onChange: setSearch,
    placeholder: t("common:search"),
  };
  const cardProps = {
    onEdit,
    onClone,
    onDelete,
    readOnly,
    isClonePending,
    isDeletePending,
  };

  return (
    <div className="space-y-2 md:space-y-6">
      {isPhone ? (
        <PhoneListTop
          search={searchField}
          summary={t("models.count", { count: shown.length })}
          sortLabel={t("list.sort.name")}
        />
      ) : (
        <ListControlBar
          search={searchField}
          resultCount={needle ? shown.length : undefined}
        />
      )}
      {shown.length === 0 ? (
        <p className="text-sm text-on-muted text-center py-8">
          {t("common:noResults")}
        </p>
      ) : isPhone ? (
        <PhoneList>
          {shown.map((m) => (
            <ModelPhoneRow key={m.id} model={m} {...cardProps} />
          ))}
        </PhoneList>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((m) => (
            <ModelGridCard key={m.id} model={m} {...cardProps} />
          ))}
        </div>
      )}
    </div>
  );
}
