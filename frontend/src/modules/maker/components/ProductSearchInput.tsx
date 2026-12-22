import { useTranslation } from "react-i18next";
import { ClipboardList } from "lucide-react";
import { ProductQuickCreateSearch } from "@/modules/shared/components/ProductQuickCreateSearch";
import {
  makerProductsApi,
  type ProductOption,
} from "@/modules/maker/api/products";
import { useTemplateIdsWithBom } from "@/modules/maker/hooks/useBom";
import { InlineQueryError } from "@/components/ui/QueryResult";

interface ProductSearchInputProps {
  /** Called when the user selects a product from the dropdown. */
  onSelect: (product: ProductOption) => void;
  /** Accessibility label shown above the input. */
  label?: string;
  /** Placeholder for the search input. */
  placeholder?: string;
  /** Test id prefix for the input + result buttons. */
  testId?: string;
  /**
   * A product the picked one cannot be: the composition form passes the
   * recipe's own output product, which the server refuses as a self-reference
   * — offering it invited a 400 the search could have prevented.
   */
  excludeTemplateId?: string | null;
  /**
   * Mark each result that already has a formula. The output search turns
   * this on: picking a product with no formula is how a reader lands on the
   * "no recipe" dead end four screens later, and the marker says so before
   * the pick, not after.
   */
  formulaBadge?: boolean;
  /** Hears the text in the box while no product is picked. */
  onQueryChange?: (query: string) => void;
  /**
   * The unit a product created in the search starts in. None by default: a
   * product keeps its unit once it has stock, so the reader picks it. A
   * caller whose output is counted passes pieces.
   */
  defaultUomSymbol?: string | null;
  /**
   * Creates a product from the typed name and unit. A sheet that may be
   * abandoned stages the product instead, so leaving creates nothing.
   */
  createProduct?: (name: string, uomId: string) => Promise<ProductOption>;
}

/** How many products the list shows. */
const SHOWN = 10;
/** The most the product search gives in one answer. */
const SEARCH_MOST = 50;

/**
 * The maker module's product search: the shared quick-create search wired to
 * the maker's own search endpoint and create call, plus the two things only
 * this module marks or filters — products that already have a formula, and the
 * recipe's own output.
 *
 * All dropdown behaviour — portal, debounce, keyboard, ARIA — lives in the
 * shared combobox, and the create-on-the-spot panel in the shared search.
 */
export function ProductSearchInput({
  onSelect,
  label,
  placeholder,
  testId = "maker-product-search",
  excludeTemplateId,
  formulaBadge = false,
  onQueryChange,
  defaultUomSymbol,
  createProduct = makerProductsApi.create,
}: ProductSearchInputProps) {
  const { t } = useTranslation("maker");
  const {
    data: formulaTemplateIds,
    isError: formulasFailed,
    error: formulasError,
    refetch: refetchFormulas,
  } = useTemplateIdsWithBom(formulaBadge);
  const formulaIds = new Set(formulaTemplateIds ?? []);

  return (
    <div className="space-y-1.5">
      <ProductQuickCreateSearch
        onSelect={onSelect}
        onQueryChange={onQueryChange}
        search={async (query) => {
          // What can be made is what the reader looks for when making it:
          // a product with a formula comes before the raw material it is
          // made from ("Smoked bacon" above "Pork belly"). It is looked for
          // among as many matches as the search gives, not only among the
          // ten shown, or a common word would rank it out of the list.
          const products = (
            await makerProductsApi.search(
              query,
              formulaBadge ? SEARCH_MOST : SHOWN,
            )
          ).filter(
            (product) => product.product_template_id !== excludeTemplateId,
          );
          return formulaBadge
            ? [
                ...products.filter((p) =>
                  formulaIds.has(p.product_template_id),
                ),
                ...products.filter(
                  (p) => !formulaIds.has(p.product_template_id),
                ),
              ].slice(0, SHOWN)
            : products;
        }}
        createProduct={createProduct}
        label={label}
        placeholder={placeholder ?? t("create.searchPlaceholder")}
        testId={testId}
        defaultUomSymbol={defaultUomSymbol}
        renderOptionMeta={
          formulaBadge
            ? (product) =>
                formulaIds.has(product.product_template_id) ? (
                  <span
                    className="inline-flex items-center text-accent-700"
                    aria-label={t("create.hasBom")}
                    data-testid={`${testId}-has-formula`}
                  >
                    <ClipboardList size={14} />
                  </span>
                ) : null
            : undefined
        }
      />
      {/* A product without its formula badge reads as a product without a
        formula, which is the cue to write a second one. */}
      {formulasFailed && (
        <InlineQueryError
          error={formulasError}
          onRetry={() => void refetchFormulas()}
        />
      )}
    </div>
  );
}
