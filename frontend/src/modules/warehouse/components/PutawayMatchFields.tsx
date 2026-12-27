import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { categoryLabel } from "@/lib/i18nHelpers";
import { contextTagLabel } from "@/modules/warehouse/lib/contextTagLabel";

import { ProductCombobox } from "@/components/ui/ProductCombobox";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { SearchableCombobox } from "@/components/ui/SearchableCombobox";
import { useScopedCategories } from "@/modules/shared/hooks/useCategories";
import { useStorageTypes } from "@/modules/shared/hooks/useStorages";
import { documentsApi } from "@/modules/warehouse/api/documents";
import type { CatalogueSearchResult } from "@/modules/warehouse/api/documents";
import type { PutawayMatchForm } from "./putawayRuleForm";
import { RequiredStar, PHONE_FORM_SECTION_TITLE, cn } from "@/module-sdk";

interface PutawayMatchFieldsProps {
  form: PutawayMatchForm;
  set: <K extends keyof PutawayMatchForm>(
    key: K,
    value: PutawayMatchForm[K],
  ) => void;
  selectedTemplate: CatalogueSearchResult | null;
  onTemplateChange: (product: CatalogueSearchResult | null) => void;
}

/**
 * The four keys a putaway rule can match on, and the sentence they add up to.
 * The resolver fires on ANY filled key and ranks the match by how specific it
 * is (product -> category -> category group -> storage type); `priority` only
 * breaks ties inside one tier. Four stacked fields alone read as a conjunction.
 */
export function PutawayMatchFields({
  form,
  set,
  selectedTemplate,
  onTemplateChange,
}: PutawayMatchFieldsProps) {
  const { t } = useTranslation("warehouse");
  // The category pickers offer only what the policy keeps on general lists: a
  // rule on any other category would never fire. `keepId` keeps the edited
  // rule's own category selectable even when a module owns it, and a group
  // already on the rule is named from every category for the same reason.
  const { all: allCategories = [], scoped: categories = [] } =
    useScopedCategories(form.category_id);
  const {
    data: storageTypes = [],
    isError: storageTypesFailed,
    error: storageTypesError,
    refetch: refetchStorageTypes,
  } = useStorageTypes();

  // A closed set the server also builds, in `_validate_match_keys`, to reject
  // anything else.
  const contextTagOptions = useMemo(() => {
    const tags = new Set(
      categories.flatMap((category) => category.context_tag ?? []),
    );
    if (form.context_tag) tags.add(form.context_tag);
    return [...tags].map((tag) => ({
      id: tag,
      name: contextTagLabel(t, allCategories, tag),
    }));
  }, [allCategories, categories, form.context_tag, t]);

  const storageTypeOptions = useMemo(() => {
    // The engine matches on `type_code`; the user reads the name. A code no
    // type carries any more stays an option, so the rule still shows that it
    // asks for one.
    const options = storageTypes.map((type) => ({
      id: type.type_code,
      name: type.name,
    }));
    const code = form.location_type_code;
    if (code && !options.some((option) => option.id === code))
      options.push({ id: code, name: t("putaway.nameUnavailable") });
    return options;
  }, [form.location_type_code, storageTypes, t]);

  // The filled keys in the resolver's order, for the sentence below.
  const matchConditions = useMemo(() => {
    const category = categories.find((c) => c.id === form.category_id);
    const storageType = storageTypeOptions.find(
      (option) => option.id === form.location_type_code,
    );
    return [
      selectedTemplate?.name
        ? {
            label: t("putaway.fields.product_template", "Product"),
            value: selectedTemplate.name,
          }
        : null,
      category
        ? {
            label: t("putaway.fields.category", "Category"),
            value: categoryLabel(t, category.code, category.name),
          }
        : null,
      form.context_tag
        ? {
            label: t("putaway.fields.context_tag", "Category group"),
            value: contextTagLabel(t, allCategories, form.context_tag),
          }
        : null,
      storageType
        ? {
            label: t("putaway.fields.location_type", "Storage type"),
            value: storageType.name,
          }
        : null,
    ].filter((condition): condition is { label: string; value: string } =>
      Boolean(condition),
    );
  }, [
    allCategories,
    categories,
    storageTypeOptions,
    selectedTemplate,
    form.category_id,
    form.context_tag,
    form.location_type_code,
    t,
  ]);

  return (
    <div className="space-y-4">
      <div>
        <p
          className={cn(
            "text-[10px] font-medium uppercase tracking-widest text-on-muted",
            PHONE_FORM_SECTION_TITLE,
          )}
        >
          {t("putaway.match.section", "Match conditions")}
          <RequiredStar />
        </p>
        <p className="mt-1 text-xs text-on-secondary">
          {t(
            "putaway.match.any_hint",
            "Fill in at least one. The rule takes goods that meet any one of the conditions, so each condition you add widens it.",
          )}
        </p>
      </div>

      <div className="space-y-1.5">
        <ProductCombobox
          value={selectedTemplate}
          onSelect={(product) => {
            onTemplateChange(product);
            set("product_template_id", product.product_template_id);
          }}
          onClear={() => {
            onTemplateChange(null);
            set("product_template_id", "");
          }}
          search={(q) => documentsApi.productSearch(q)}
          placeholder={t(
            "putaway.placeholders.product_template",
            "Select product",
          )}
          // The combobox takes the sentence-case label of the dialog's other
          // match fields.
          label={t("putaway.fields.product_template", "Product")}
        />
      </div>

      <SearchableCombobox
        label={t("putaway.fields.category", "Category")}
        // Without a title every picker is named "Select", so a screen reader
        // cannot tell the category from the location.
        title={t("putaway.fields.category", "Category")}
        options={categories.map((c) => ({
          id: c.id,
          name: categoryLabel(t, c.code, c.name),
        }))}
        value={form.category_id}
        onChange={(id) => set("category_id", id)}
        placeholder={t("putaway.placeholders.category", "Select category")}
        searchPlaceholder={t("common:actions.search", "Search")}
      />

      {/* A field with nothing to pick stays away, as it would send the user
          looking for a value the organization has not defined; a failed
          storage-type list says so instead. */}
      {/* One column at every width. `grid-cols-1` is `minmax(0, 1fr)`: the
          bare implicit column is `auto`, which a selected group's long list
          of category names stretches past a phone's form. Two half-width
          pickers cut the placeholders. */}
      <div className="grid grid-cols-1 gap-3">
        {contextTagOptions.length > 0 && (
          <SearchableCombobox
            label={t("putaway.fields.context_tag", "Category group")}
            title={t("putaway.fields.context_tag", "Category group")}
            options={contextTagOptions}
            value={form.context_tag}
            onChange={(id) => set("context_tag", id)}
            placeholder={t(
              "putaway.placeholders.context_tag",
              "Select category group",
            )}
            searchPlaceholder={t("common:actions.search", "Search")}
          />
        )}
        {storageTypesFailed && (
          <InlineQueryError
            error={storageTypesError}
            onRetry={() => void refetchStorageTypes()}
          />
        )}
        {storageTypeOptions.length > 0 && (
          <SearchableCombobox
            label={t("putaway.fields.location_type", "Storage type")}
            title={t("putaway.fields.location_type", "Storage type")}
            options={storageTypeOptions}
            value={form.location_type_code}
            onChange={(id) => set("location_type_code", id)}
            placeholder={t("putaway.placeholders.location_type", "Pick a type")}
            searchPlaceholder={t("common:actions.search", "Search")}
          />
        )}
      </div>

      {matchConditions.length > 0 && (
        <p
          data-testid="putaway-match-summary"
          className="rounded-md bg-surface-inset/60 px-3 py-2 text-xs text-on-secondary"
        >
          {/* A colon list, because a sentence built from nominative field
              labels cannot decline: "fires for category group X" needs a
              genitive in pl/de/fr. */}
          {t("putaway.match.summary_prefix", "This rule fires when:")}{" "}
          {matchConditions
            .map((c) => `${c.label} = ${c.value}`)
            .join(` ${t("putaway.match.or", "or")} `)}
          {matchConditions.length > 1 && (
            <>
              {". "}
              {t(
                "putaway.match.specificity",
                "If more than one matches, the most specific wins: {{winner}}.",
                { winner: matchConditions[0].label },
              )}
            </>
          )}
        </p>
      )}
    </div>
  );
}
