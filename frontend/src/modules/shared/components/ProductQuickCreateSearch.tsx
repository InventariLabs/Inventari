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
  /** Create a product from the typed name and the chosen unit. */
  createProduct: (name: string, uomId: string) => Promise<T>;
  label?: string;
  placeholder?: string;
  /** Prefix for `data-testid` on the input, the results and the create panel. */
  testId: string;
  /**
   * Unit of measure to seed the quick-create select with. Callers that
   * already hold a unit for the line pass it down, so the panel does not
   * re-ask for an answer that is on screen.
   */
  defaultUomId?: string | null;
  /** The same seed for a caller that knows the unit by its symbol only. */
  defaultUomSymbol?: string | null;
  /** Name the search opens with — see `ProductCombobox`'s `initialQuery`. */
  initialQuery?: string;
  renderOptionMeta?: (product: T) => React.ReactNode;
  /** Hears the text in the box — see `ProductCombobox`'s `onQueryChange`. */
  onQueryChange?: (query: string) => void;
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
  // Only what the reader picked here is kept; until then the select follows
  // the caller's default, which may arrive after the panel or change with the
  // line it serves.
  const [pickedUomId, setPickedUomId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const uomId = pickedUomId ?? defaultId;

  async function create(name: string) {
    if (!name || creating || !uomId) return;
    setCreating(true);
    try {
      const product = await createProduct(name, uomId);
      // A first product changes "is the catalogue empty" for every screen
      // that gates on it (price lists, reorder rules); left alone they keep
      // saying "no products" until their cache expires.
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
      {/* An empty list of units reads as a catalogue without any, and the
          product cannot be created without one. */}
      {units.failed && (
        <InlineQueryError
          error={units.error}
          message={t("productQuickCreate.unitsLoadFailed")}
          onRetry={() => void units.refetch()}
        />
      )}
      {/* A disabled button swallows the click silently (`pointer-events-none`),
          so the reason it waits lives here, told to the pointer and to screen
          readers alike. */}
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
  /** The typed name that matched nothing, which the product is made from. */
  query: string;
  /** Prefix for `data-testid` on the panel's controls. */
  testId: string;
}

/**
 * The way out of a search that matched nothing: make the typed name a
 * product in a unit the catalogue can measure it with.
 *
 * The combobox renders it under an empty answer, and the receive screen's
 * scan field renders it in its own list: scanning needs Enter to take the
 * first hit, so that field keeps its list but offers the same door.
 */
export function ProductQuickCreatePanel<T>({
  query,
  testId,
  ...options
}: ProductQuickCreatePanelProps<T>) {
  const { t } = useTranslation("common");
  const { units, uomId, pickUom, creating, create } =
    useProductQuickCreate(options);

  return (
    <div className="p-3 space-y-2">
      <p className="text-xs text-on-muted [overflow-wrap:anywhere]">
        {t("productQuickCreate.noMatch", { query })}
      </p>
      {/* The unit is asked here, beside the button that creates the
          product, and nowhere else: a reason for a disabled button that
          lies in another field is one the reader never finds. */}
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
        // tailwind.config.js, so the dark variants silently did not exist and
        // the button kept its light background in dark mode.
        className="w-full justify-start rounded-lg border border-dashed border-accent/40 bg-accent/10 px-3 py-2.5 text-left text-sm text-accent-700 hover:bg-accent/20 dark:text-accent-300"
        data-testid={`${testId}-create`}
      >
        {/* A name with no space in it has nowhere to break: without its own
            wrapping span it pushes the button past the panel. */}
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
 * The shared `ProductCombobox` plus the one thing a search alone cannot do:
 * a search that matches nothing is a dead end unless the user can create the
 * product on the spot — the app has no "new product" screen, so creating one
 * from the typed name is offered here. It asks for a unit as well: a product
 * without one gives a module no measure for any quantity it later shows.
 *
 * Every module that lets a person pick a product and may meet an empty
 * catalogue wires this to its own search and its own create call; all
 * dropdown behaviour — portal, debounce, keyboard, ARIA — stays in the
 * combobox.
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
      renderNoResults={(query, select) => (
        <ProductQuickCreatePanel
          query={query}
          createProduct={createProduct}
          onSelect={select}
          testId={testId}
          defaultUomId={defaultUomId}
          defaultUomSymbol={defaultUomSymbol}
        />
      )}
    />
  );
}
