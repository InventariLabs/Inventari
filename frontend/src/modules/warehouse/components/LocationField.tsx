import { useTranslation } from "react-i18next";
import { storageModuleBadge } from "@/utils/storageModuleBadge";
import {
  SearchableCombobox,
  type SearchableComboboxProps,
} from "@/components/ui/SearchableCombobox";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useLocationPicker, useNewLocationSheet } from "@/module-sdk";
import type { LocationScope } from "@/module-sdk";

/**
 * A location field: the places a scope offers, searched on the server as the
 * reader types. A stock flow's scope is the default — the places that may
 * hold goods. `except` leaves places out of the offer (a move cannot end
 * where it starts; a list of targets does not offer a target twice).
 *
 * A search that failed says so, with a way to try again: an empty list would
 * read as "this organization has no places".
 */
export function LocationField({
  except,
  scope = { purpose: "stock" },
  value,
  onChange,
  creatable = false,
  onCreateNew,
  createLabel,
  ...rest
}: Omit<SearchableComboboxProps, "options" | "loading" | "onSearchChange"> & {
  except?: ReadonlyArray<string | null | undefined>;
  scope?: LocationScope;
  /**
   * Whether the picker offers to make a place that is not on the list. Off
   * by default; only a destination field — where goods are put — creates a
   * place, never a source or a selector.
   */
  creatable?: boolean;
}) {
  const { t } = useTranslation();
  const picker = useLocationPicker(scope, value);
  const { startCreate, sheet: createSheet } = useNewLocationSheet((storage) =>
    onChange(storage.id),
  );
  // A place a module owns says whose it is.
  const options = picker.options
    .filter((option) => !except?.includes(option.id))
    .map(({ contextTag, ...option }) => ({
      ...option,
      badge: storageModuleBadge(t, contextTag),
    }));
  const create = onCreateNew ?? (creatable ? startCreate : undefined);
  return (
    <>
      <SearchableCombobox
        {...rest}
        value={value}
        onChange={onChange}
        options={options}
        loading={picker.loading}
        onSearchChange={picker.setSearch}
        onCreateNew={create}
        createLabel={
          create ? (createLabel ?? t("locations:addNew.title")) : undefined
        }
        alwaysOfferCreate={Boolean(create)}
      />
      {picker.error && (
        <InlineQueryError
          error={picker.error}
          onRetry={picker.retry}
          className="sm:col-span-2"
        />
      )}
      {createSheet}
    </>
  );
}
