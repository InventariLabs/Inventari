import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { NativeSelect } from "@/components/ui/NativeSelect";
import {
  ProductCombobox,
  type ProductComboboxOption,
} from "@/components/ui/ProductCombobox";
import { extractApiError } from "@/lib/errors";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { unitLabel } from "@/lib/i18nHelpers";
import { queryKeys } from "@/hooks/queries/keys";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";

/** The product name column's length; the create refuses anything longer. */
export const PRODUCT_NAME_MAX_LENGTH = 255;

interface ProductQuickCreateSearchProps<T extends ProductComboboxOption> {
  /** Called with the picked product, or with the one just created. */
  onSelect: (product: T) => void;
  /** Server-side product search, called with the debounced query. */
  search: (query: string) => Promise<T[]>;
  /**
   * Create a product from the typed name and the chosen unit. `null` for an
   * account that may not create one: the search then only picks.
   */
  createProduct: ((name: string, uomId: string) => Promise<T>) | null;
  label?: string;
  placeholder?: string;
  /** Prefix for `data-testid` on the input, the results and the create panel. */
  testId: string;
  /**
   * Seeds the quick-create unit select, for a caller that already holds a unit
   * for the line.
   */
  defaultUomId?: string | null;
  /** The same seed for a caller that knows the unit by its symbol only. */
  defaultUomSymbol?: string | null;
  /** Name the search opens with — see `ProductCombobox`'s `initialQuery`. */
  initialQuery?: string;
  renderOptionMeta?: (product: T) => React.ReactNode;
  /** Hears the text in the box — see `ProductCombobox`'s `onQueryChange`. */
  onQueryChange?: (query: string) => void;
  /** Takes the focus as it mounts, where a press on a button opened it. */
  focusOnMount?: boolean;
}

/** The unit a freshly made product was made in, for the caller's own line. */
export interface CreatedProductUnit {
  id: string;
  symbol: string | null;
}

interface QuickCreateOptions<T> {
  /** Create a product from the typed name and the chosen unit. */
  createProduct: (name: string, uomId: string) => Promise<T>;
  /** Called with the made product and the unit it was made in. */
  onSelect: (product: T, unit: CreatedProductUnit) => void;
  /** Seed the unit select with a unit the caller already holds. */
  defaultUomId?: string | null;
  /** The same seed for a caller that knows the unit by its symbol only. */
  defaultUomSymbol?: string | null;
}

/** Making a product from a name: the unit it is measured in, and the save. */
export function useProductQuickCreate<T>({
  createProduct,
  onSelect,
  defaultUomId,
  defaultUomSymbol,
}: QuickCreateOptions<T>) {
  const { t } = useTranslation("common");
  const queryClient = useQueryClient();
  const { data: uoms = [], isError, error, refetch } = useFlatUoms();
  const units = { uoms, failed: isError, error, refetch };
  const defaultId =
    uoms.find(
      (u) =>
        (defaultUomId && u.id === defaultUomId) ||
        (!defaultUomId && defaultUomSymbol && u.symbol === defaultUomSymbol),
    )?.id ?? "";
  // Only the reader's own pick is kept; until then the select follows the
  // caller's default, which may arrive after the panel or change with the line.
  const [pickedUomId, setPickedUomId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const uomId = pickedUomId ?? defaultId;

  async function create(name: string) {
    if (!name || creating || !uomId) return;
    setCreating(true);
    try {
      const product = await createProduct(name, uomId);
      // A first product changes "is the catalogue empty" for the screens that
      // gate on it (price lists, reorder rules).
      void queryClient.invalidateQueries({
        queryKey: queryKeys.productTemplates.count,
      });
      onSelect(product, {
        id: uomId,
        symbol: uoms.find((u) => u.id === uomId)?.symbol ?? null,
      });
    } catch (failure) {
      // The name stays, so the user can retry or refine it.
      toast.error(extractApiError(failure, t("productQuickCreate.error")));
    } finally {
      setCreating(false);
    }
  }

  return { units, uomId, pickUom: setPickedUomId, creating, create };
}

/** The unit a new product is measured in, asked where the product is made. */
export function QuickCreateUnitField({
  units,
  uomId,
  onChange,
  testId,
}: {
  units: ReturnType<typeof useProductQuickCreate>["units"];
  uomId: string;
  onChange: (uomId: string) => void;
  testId: string;
}) {
  const { t } = useTranslation("common");
  return (
    <>
      <NativeSelect
        label={t("productQuickCreate.uom")}
        value={uomId}
        onChange={(e) => onChange(e.target.value)}
        data-testid={`${testId}-uom`}
      >
        <option value="">{t("productQuickCreate.uomPlaceholder")}</option>
        {units.uoms.map((uom) => (
          <option key={uom.id} value={uom.id}>
            {unitLabel(t, uom.symbol)}
          </option>
        ))}
      </NativeSelect>
      {/* An empty list of units would read as a catalogue without any, and the
          product cannot be created without one. */}
      {units.failed && (
        <InlineQueryError
          error={units.error}
          message={t("productQuickCreate.unitsLoadFailed")}
          onRetry={() => void units.refetch()}
        />
      )}
      {/* A disabled button swallows the click silently (`pointer-events-none`),
          so the reason is written here, for the pointer and screen readers
          alike. */}
      {!uomId && (
        <p
          className="text-xs text-on-muted"
          data-testid={`${testId}-uom-required`}
          id={`${testId}-uom-required`}
        >
          {t("productQuickCreate.uomRequired")}
        </p>
      )}
    </>
  );
}

interface ProductQuickCreatePanelProps<T> extends QuickCreateOptions<T> {
  /** The typed name, which no product carries and the product is made from. */
  query: string;
  /** Other products matched the name, so it must not read "nothing matched". */
  besideMatches?: boolean;
  /** Prefix for `data-testid` on the panel's controls. */
  testId: string;
}

/**
 * The way out of a search that did not find the typed name: make it a product
 * in a chosen unit.
 *
 * Rendered by the combobox and by the receive screen's scan field, which keeps
 * its own list because scanning needs Enter to take the first hit.
 */
export function ProductQuickCreatePanel<T>({
  query,
  besideMatches,
  testId,
  ...options
}: ProductQuickCreatePanelProps<T>) {
  const { t } = useTranslation("common");
  const { units, uomId, pickUom, creating, create } =
    useProductQuickCreate(options);

  return (
    // Named, so that a screen reader says what the unit is asked for when the
    // focus lands on it first.
    <div
      role="group"
      aria-label={t("productQuickCreate.addAsNew", { name: query })}
      className="p-3 space-y-2"
    >
      {!besideMatches && (
        <p className="text-xs text-on-muted [overflow-wrap:anywhere]">
          {t("productQuickCreate.noMatch", { query })}
        </p>
      )}
      {/* The unit is asked beside the button it unlocks: the reason for a
          disabled button is not found in another field. */}
      <QuickCreateUnitField
        units={units}
        uomId={uomId}
        onChange={pickUom}
        testId={testId}
      />
      <Button
        size="content"
        type="button"
        variant="ghost"
        onClick={() => void create(query)}
        disabled={creating || !uomId}
        aria-describedby={!uomId ? `${testId}-uom-required` : undefined}
        leftIcon={<Plus size={16} className="shrink-0" />}
        // Semantic accent tokens, not numbered shades: `accent` has no 950 in
        // tailwind.config.js, so such a dark variant would silently do nothing.
        className="w-full justify-start rounded-lg border border-dashed border-accent/40 bg-accent/10 px-3 py-2.5 text-left text-sm text-accent-700 hover:bg-accent/20"
        data-testid={`${testId}-create`}
      >
        {/* A name without spaces has nowhere to break and would push the button
            past the panel. */}
        <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
          {creating
            ? t("productQuickCreate.creating")
            : t("productQuickCreate.addAsNew", { name: query })}
        </span>
      </Button>
    </div>
  );
}

/**
 * `ProductCombobox` that also offers to create the product when no match has
 * the typed name; the app has no "new product" screen. It asks for a unit too, because
 * a product without one gives a module no measure for its quantities.
 *
 * A module passes its own search and create call. Portal, debounce, keyboard
 * and ARIA stay in the combobox.
 */
export function ProductQuickCreateSearch<T extends ProductComboboxOption>({
  onSelect,
  search,
  createProduct,
  label,
  placeholder,
  testId,
  defaultUomId,
  defaultUomSymbol,
  initialQuery,
  renderOptionMeta,
  onQueryChange,
  focusOnMount,
}: ProductQuickCreateSearchProps<T>) {
  return (
    <ProductCombobox
      value={null}
      onSelect={onSelect}
      search={search}
      label={label}
      placeholder={placeholder}
      testId={testId}
      initialQuery={initialQuery}
      maxLength={PRODUCT_NAME_MAX_LENGTH}
      renderOptionMeta={renderOptionMeta}
      onQueryChange={onQueryChange}
      focusOnMount={focusOnMount}
      createsFromQuery={!!createProduct}
      renderNoResults={
        createProduct
          ? (query, select, besideMatches) => (
              <ProductQuickCreatePanel
                query={query}
                besideMatches={besideMatches}
                createProduct={createProduct}
                onSelect={select}
                testId={testId}
                defaultUomId={defaultUomId}
                defaultUomSymbol={defaultUomSymbol}
              />
            )
          : undefined
      }
    />
  );
}
