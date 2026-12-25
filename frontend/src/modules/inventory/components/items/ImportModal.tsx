import { useState } from "react";
import { useIsFetching, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { itemsApi } from "@/lib/api/items";
import { storagesApi } from "@/lib/api/storages";
import { getEveryPage } from "@/module-sdk";
import { queryKeys } from "@/hooks/queries/keys";
import type { ItemImportOutcome } from "@/components/import/types";
import { Checkbox } from "@/components/ui/Checkbox";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { ImportWizardSheet } from "@/components/import/ImportWizardSheet";
import type { ImportMapping, MappingField } from "@/components/import/types";
import { useImportItems } from "@/modules/inventory/hooks/useItemMutations";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useShowInventoryValue } from "@/modules/shared/hooks/useShowInventoryValue";
import type { LabelMatchMode } from "@/lib/api/items";
import { useScopedCategories } from "@/modules/shared/hooks/useCategories";
import type {
  CategoryDTO,
  FieldDefinition,
  StorageLocationSummary,
} from "@/types";
import { locationFieldKey, suggestMapping } from "./importMapping";
import { ImportOverwriteWarning } from "./ImportOverwriteWarning";
import { ImportRepeatWarning } from "./ImportRepeatWarning";
import { ImportResultDetails } from "./ImportResultDetails";
import {
  ImportReadingChoices,
  type SheetReading,
} from "./ImportReadingChoices";
import { useGrocySource } from "./grocySource";

interface Props {
  onClose: () => void;
}

/** Column keys the importer understands, in the order they are offered. */
const MAPPING_FIELDS: {
  key: string;
  labelKey: string;
  required?: boolean;
  date?: boolean;
  number?: boolean;
}[] = [
  { key: "name", labelKey: "items:import.fields.name", required: true },
  { key: "sku", labelKey: "items:import.fields.sku" },
  { key: "quantity", labelKey: "items:import.fields.quantity", number: true },
  { key: "unit", labelKey: "items:import.fields.unit" },
  {
    key: "expiry_date",
    labelKey: "items:import.fields.expiryDate",
    date: true,
  },
  {
    key: "freeze_date",
    labelKey: "items:import.fields.freezeDate",
    date: true,
  },
  {
    key: "location",
    labelKey: "items:import.fields.storageLocation",
  },
  { key: "sublocation", labelKey: "items:import.fields.sublocation" },
  { key: "category", labelKey: "items:import.fields.category" },
  { key: "brand", labelKey: "items:import.fields.brand" },
  { key: "barcode", labelKey: "items:import.fields.barcode" },
  { key: "serial_number", labelKey: "items:import.fields.serialNumber" },
  {
    key: "purchase_price",
    labelKey: "items:import.fields.purchasePrice",
    number: true,
  },
  {
    key: "min_quantity",
    labelKey: "items:import.fields.stockAlert",
    number: true,
  },
  {
    key: "description",
    labelKey: "items:import.fields.description",
  },
  {
    key: "record_id",
    labelKey: "items:import.fields.recordId",
  },
  { key: "label_code", labelKey: "items:import.fields.labelCode" },
];

/**
 * The product fields any location or category sets, once per key. A field set
 * on a warehouse applies to every shelf inside it, and one set on a category
 * to every product filed under it; the importer fills it for each row whose
 * location or category has it. Money and file fields stay out: a cell has no
 * currency or upload to give them, and so do the platform's own fields, which
 * have columns of their own.
 */
function productFields(
  storages: StorageLocationSummary[] | undefined,
  categories: CategoryDTO[] | undefined,
): FieldDefinition[] {
  const byKey = new Map<string, FieldDefinition>();
  const offer = (f: FieldDefinition) => {
    if (f.type === "money" || f.type === "file" || f.is_system) return;
    if (!byKey.has(f.key)) byKey.set(f.key, f);
  };
  (storages ?? []).forEach((s) => (s.field_definitions ?? []).forEach(offer));
  (categories ?? []).forEach((c) =>
    ((c.field_definitions ?? []) as FieldDefinition[]).forEach(offer),
  );
  return [...byKey.values()];
}

/** Whether any location or category asks its products for this field. */
function tracksField(
  key: string,
  storages: StorageLocationSummary[] | undefined,
  categories: CategoryDTO[] | undefined,
): boolean {
  return [...(storages ?? []), ...(categories ?? [])].some((owner) =>
    ((owner.field_definitions ?? []) as FieldDefinition[]).some(
      (f) => f.key === key,
    ),
  );
}

/**
 * The categories that ask for a money or file field. A cell carries neither,
 * so a row of such a category is refused whatever the file holds — said
 * before the import runs, not after every row of it has failed.
 */
function categoriesNeedingUncarriableFields(
  categories: CategoryDTO[] | undefined,
): { categories: string[]; fields: string[] } {
  const names = new Set<string>();
  const fields = new Set<string>();
  (categories ?? []).forEach((c) =>
    ((c.field_definitions ?? []) as FieldDefinition[]).forEach((f) => {
      if (!f.required || f.is_system) return;
      if (f.type !== "money" && f.type !== "file") return;
      names.add(c.name);
      fields.add(f.label ?? f.key);
    }),
  );
  return { categories: [...names], fields: [...fields] };
}

/** What a row does when it names stock already here. */
const LABEL_MATCH_MODES: LabelMatchMode[] = ["add", "skip", "overwrite"];

/** The columns a row can name stock already here by. */
const MATCH_COLUMNS = ["record_id", "label_code", "sku", "barcode"] as const;

export default function ImportModal({ onClose }: Props) {
  const { t } = useTranslation(["common", "items", "inventory"]);
  const importMutation = useImportItems();
  // The backend gates founding locations on locations:write and founding
  // categories on categories:write, so the two flags are two toggles, each
  // shown only to an account that holds the key it spends. One switch wired
  // to both flags left an account holding just one of the keys no setting
  // under which its permission worked. A hidden toggle is not an ignored
  // one: its flag posts false, and the backend's own gate stays the
  // authority when a session outlives a role change.
  const canWriteCategories = useCanWrite("categories");
  const canWriteStorages = useCanWrite("locations");
  const [createCategories, setCreateCategories] = useState(true);
  const [createLocations, setCreateLocations] = useState(true);
  const [onLabelMatch, setOnLabelMatch] = useState<LabelMatchMode>("overwrite");
  const [reading, setReading] = useState<SheetReading>({
    locationSlash: "path",
    countAsOne: false,
  });

  // A product's own purchase price follows the fields its location tracks,
  // not the "Show inventory value" switch: with the switch off the column is
  // still offered where any location the import can reach tracks Price, and
  // the price is sent only then — the header suggestion would otherwise map
  // it unseen. The server is asked for one such location: the read of the
  // fields below returns only locations with fields of their own.
  const showInventoryValue = useShowInventoryValue();
  const {
    data: pricePlaces,
    error: priceError,
    refetch: refetchPrice,
  } = useQuery({
    queryKey: [...queryKeys.storages.all, "import-price"],
    queryFn: () =>
      storagesApi.getPage({ tracks_price: true, counts: false, limit: 1 }),
    enabled: !showInventoryValue,
    staleTime: 60_000,
  });
  const priceOffered = showInventoryValue || (pricePlaces?.total ?? 0) > 0;

  // The product fields the locations and categories set become columns of the
  // mapping, so
  // this dialog — and only this dialog, once opened — reads them all. The
  // counts are not asked for: nothing here prints a number.
  const {
    data: storages,
    error: fieldsError,
    refetch: refetchFields,
  } = useQuery({
    queryKey: [...queryKeys.storages.all, "import-fields"],
    queryFn: () =>
      getEveryPage<StorageLocationSummary>("/locations", {
        counts: false,
        with_fields: true,
      }),
    staleTime: 60_000,
  });
  const {
    all: allCategories,
    scoped: categories,
    error: categoriesError,
    refetch: refetchCategories,
  } = useScopedCategories();
  // Grocy writes no export: its tile reads Grocy's own database file and
  // reviews it in place of a sheet's columns.
  const grocy = useGrocySource(allCategories);
  // A freeze date is a field a category or a location asks for. Where none
  // does, it is offered only for a file that has such a column.
  const [fileHasFreezeDate, setFileHasFreezeDate] = useState(false);
  const freezeDateOffered =
    fileHasFreezeDate || tracksField("freeze_date", storages, categories);
  const priced = priceOffered
    ? MAPPING_FIELDS
    : MAPPING_FIELDS.filter((f) => f.key !== "purchase_price");
  const offered = priced.filter(
    (f) => f.key !== "freeze_date" || freezeDateOffered,
  );
  // A cell carries no currency: the column says which one its prices are
  // stored in.
  const currency = useOrganizationCurrency();
  const ownFields = productFields(storages, categories);
  const unsupported = categoriesNeedingUncarriableFields(categories);
  const fields: MappingField[] = [
    ...offered.map((f) => ({
      key: f.key,
      label:
        f.key === "purchase_price" && currency
          ? `${t(f.labelKey)} (${currency})`
          : t(f.labelKey),
      required: f.required,
      date: f.date,
      number: f.number,
    })),
    // A user's field keeps the words its label was given, and a date field
    // reads its column the way the import stores it.
    ...ownFields.map((f) => ({
      key: locationFieldKey(f.key),
      label: f.label ?? f.key,
      date: f.type === "date",
    })),
  ];

  /** The mapping as the import receives it, and so as it is checked. */
  const sent = (mapping: ImportMapping) =>
    priceOffered ? mapping : { ...mapping, purchase_price: "" };

  // The import is what confirms the warning, so it waits for the check to
  // answer; a check that failed says so and holds nothing back.
  const checking = useIsFetching({ queryKey: queryKeys.items.importChecks });

  /** The first line a reader sees. It names what the file did: the products
   *  it made, the records it added to products that were already there, and in
   *  the overwrite mode the rows it overwrote, and those left alone — "Added 2 products" over a row
   *  that was stock of a product the shop had called a new product one. */
  const summary = (result: ItemImportOutcome) => {
    const madeProducts = result.imported - result.joined_existing;
    // Records a later row filed under a product the file itself made are not
    // "a product you already had".
    const joinedBefore = result.joined_existing - result.joined_earlier;
    const parts = [
      result.updated > 0
        ? t("items:import.matchedUpdated", { count: result.updated })
        : null,
      madeProducts > 0
        ? t("items:import.added", { count: madeProducts })
        : null,
      joinedBefore > 0
        ? t("items:import.addedToExisting", { count: joinedBefore })
        : null,
      // A move from Grocy says it in its own words, below the tiles.
      result.skipped > 0 && !grocy.active
        ? t("items:import.matchedSkipped", { count: result.skipped })
        : null,
    ].filter(Boolean);
    return parts.length > 0
      ? parts.join(" · ")
      : t("items:import.added", { count: 0 });
  };

  return (
    <ImportWizardSheet<ItemImportOutcome>
      onClose={onClose}
      title={t("items:import.title")}
      formats={t("items:import.formats")}
      fields={fields}
      requiredField="name"
      // Without the category answer the mapping lacks their fields and the
      // warning about the ones a cell cannot fill is silent: a gap is not
      // "no categories", and processing would fail every row of them. The
      // same for the price: run before that answer, it would be left out.
      canRun={
        checking === 0 &&
        categories !== undefined &&
        (showInventoryValue || pricePlaces !== undefined)
      }
      analyze={(file) => {
        grocy.forget();
        return itemsApi.analyzeImport(file);
      }}
      suggest={(headers) => {
        const mapping = suggestMapping(
          headers,
          ownFields,
          Object.fromEntries(priced.map((f) => [f.key, t(f.labelKey)])),
        );
        setFileHasFreezeDate(Boolean(mapping.freeze_date));
        return mapping;
      }}
      run={(file, mapping, onProgress) =>
        importMutation.mutateAsync({
          file,
          mapping: sent(mapping),
          createLocations: canWriteStorages && createLocations,
          createCategories: canWriteCategories && createCategories,
          onLabelMatch,
          ...reading,
          onProgress,
        })
      }
      texts={{
        analyzeFailed: t("inventory:toasts.importFailedToAnalyze"),
        importFailed: t("inventory:toasts.importFailed"),
        wait: t("items:import.pleaseWait"),
        added: (count) => t("items:import.added", { count }),
        summary,
        closeAndView: t("items:import.closeAndView"),
      }}
      fileSource={grocy.source}
      mappingExtras={({ file, headers, mapping, setMapping, filledCounts }) => (
        <>
          {/* Without the answer the columns the locations add are missing
              from the mapping, and a column of the file that belongs to one
              would be left out of the import without a word. */}
          {fieldsError && (
            <InlineQueryError
              className="px-2"
              error={fieldsError}
              onRetry={() => void refetchFields()}
            />
          )}
          {priceError && (
            <InlineQueryError
              className="px-2"
              error={priceError}
              onRetry={() => void refetchPrice()}
            />
          )}
          {categoriesError != null && (
            <InlineQueryError
              className="px-2"
              error={categoriesError}
              onRetry={refetchCategories}
            />
          )}
          {unsupported.categories.length > 0 && (
            <p
              role="note"
              className="px-2 text-sm text-amber-700 dark:text-amber-400"
            >
              {t("items:import.unsupportedRequiredFields", {
                categories: unsupported.categories
                  .map((name) => t("items:import.quotedName", { name }))
                  .join(", "),
                fields: unsupported.fields.join(", "),
              })}
            </p>
          )}
          <ImportReadingChoices
            headers={headers}
            mapping={mapping}
            setMapping={setMapping}
            reading={reading}
            onChange={setReading}
          />
          {/* What the import will and will not do to what is already there. */}
          <div className="px-2">
            <ChoiceGroup
              label={t("items:import.labelMatch.label")}
              hint={t("items:import.labelMatch.hint")}
              layout="grid"
              options={LABEL_MATCH_MODES.map((mode) => ({
                id: mode,
                label: t(`items:import.labelMatch.modes.${mode}`),
              }))}
              value={onLabelMatch}
              onChange={(mode) => setOnLabelMatch(mode as LabelMatchMode)}
            />
            <p className="mt-2 text-sm text-on-secondary">
              {t(`items:import.labelMatch.notes.${onLabelMatch}`)}
            </p>
            {onLabelMatch === "overwrite" && file && (
              <ImportOverwriteWarning
                file={file}
                mapping={sent(mapping)}
                countAsOne={reading.countAsOne}
                choices={{
                  locationSlash: reading.locationSlash,
                  createLocations: canWriteStorages && createLocations,
                  createCategories: canWriteCategories && createCategories,
                }}
              />
            )}
            {onLabelMatch === "add" && file && (
              <ImportRepeatWarning
                file={file}
                mapping={mapping}
                countAsOne={reading.countAsOne}
              />
            )}
            {onLabelMatch !== "add" &&
              MATCH_COLUMNS.some((key) => mapping[key]) &&
              !MATCH_COLUMNS.some((key) => filledCounts[mapping[key]] > 0) && (
                /* A column is mapped but not one row of the whole file
                   carries a code — the count the analysis made over every
                   row, not the five the preview shows, because codes can
                   start below them. Without a code a row matches existing
                   stock only by its name and brand, and a row that matches
                   nothing is added as in the add mode, which the person
                   deserves to know before the summary says so. */
                <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">
                  {t("items:import.labelMatch.noCodesInFile")}
                </p>
              )}
          </div>
          <div className="px-2 space-y-3">
            {canWriteStorages && (
              <Checkbox
                checked={createLocations}
                onChange={(e) => setCreateLocations(e.target.checked)}
                className="w-5 h-5 rounded-lg"
                label={
                  <span className="text-sm font-semibold text-on-secondary group-hover:text-primary-600 transition-colors">
                    {t("items:import.autoCreateLocations")}
                  </span>
                }
              />
            )}
            {canWriteCategories && (
              <Checkbox
                checked={createCategories}
                onChange={(e) => setCreateCategories(e.target.checked)}
                className="w-5 h-5 rounded-lg"
                label={
                  <span className="text-sm font-semibold text-on-secondary group-hover:text-primary-600 transition-colors">
                    {t("items:import.autoCreateCategories")}
                  </span>
                }
              />
            )}
          </div>
        </>
      )}
      resultExtras={(result) => (
        <ImportResultDetails result={result} fromGrocy={grocy.active} />
      )}
    />
  );
}
