import { useTranslation } from "react-i18next";
import {
  storageModuleBadge,
  storageModuleName,
} from "@/utils/storageModuleBadge";
import {
  SearchableCombobox,
  type SearchableComboboxProps,
} from "@/components/ui/SearchableCombobox";
import { LocationSearchFailed } from "@/components/LocationSearchFailed";
import { useLocationPicker } from "@/hooks/useLocationPicker";
import { useNewLocationSheet } from "@/hooks/useNewLocationSheet";
import type { LocationScope } from "@/hooks/queries/useLocations";

/** How many left-out matches the note names; the rest stay named by the module. */
const KEPT_OUT_NAMED = 3;

type LocationComboboxProps = Omit<
  SearchableComboboxProps,
  "options" | "loading" | "onSearchChange"
> & {
  /** What the field may offer; see `LocationScope`. */
  scope?: LocationScope;
  /**
   * Offer to create a missing place. Off by default: only a destination picker
   * should create one, not a source, filter, count or setting.
   */
  creatable?: boolean;
  /** Places this pick leaves out of the offer. */
  except?: ReadonlyArray<string | null | undefined>;
};

/**
 * The location picker: server-searched pages, so the screen never holds all
 * locations. `value` is named even when not on the page.
 */
export function LocationCombobox({
  scope = {},
  value,
  onChange,
  except,
  creatable = false,
  onCreateNew,
  createLabel,
  ...rest
}: LocationComboboxProps) {
  const { t } = useTranslation();
  const picker = useLocationPicker(scope, value);
  const { startCreate, sheet: createSheet } = useNewLocationSheet((storage) =>
    onChange(storage.id),
  );
  // A place a module owns says whose it is: a bare name among the
  // organization's own locations would read as one of them.
  const options = picker.options
    .filter((option) => !except?.includes(option.id))
    .map(({ contextTag, ...option }) => ({
      ...option,
      badge: storageModuleBadge(t, contextTag),
    }));
  // A place visible in a module's tree but not offered here is named with its
  // module, so its absence does not read as a broken search.
  const owned = picker.keptOut
    .flatMap(({ name, contextTag }) => {
      const module = storageModuleName(t, contextTag);
      return module ? [{ name, module }] : [];
    })
    .slice(0, KEPT_OUT_NAMED);
  const keptOutMessage =
    owned.length > 0
      ? t("locations:picker.keptOut", {
          module: [...new Set(owned.map((place) => place.module))].join(", "),
          names: owned.map((place) => place.name).join(", "),
        })
      : undefined;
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
        listNote={keptOutMessage}
        onCreateNew={create}
        createLabel={
          create ? (createLabel ?? t("locations:addNew.title")) : undefined
        }
        alwaysOfferCreate={Boolean(create)}
        // A search that failed says nothing about whether there are places: the
        // panel says it failed and offers a retry, not "no results".
        emptyMessage={
          picker.error ? (
            <LocationSearchFailed error={picker.error} onRetry={picker.retry} />
          ) : (
            (keptOutMessage ?? rest.emptyMessage)
          )
        }
      />
      {createSheet}
    </>
  );
}
