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
  onSelect: (product: ProductOption) => void;
  label?: string;
  placeholder?: string;
  /** Prefix for the input and the result buttons. */
  testId?: string;
  /**
   * The recipe's own output, which the server refuses as an ingredient of
   * itself.
   */
  excludeTemplateId?: string | null;
  /**
   * Mark each result that already has a formula, so the reader sees which have
   * none before picking one.
   */
  formulaBadge?: boolean;
  /** The text in the box while no product is picked. */
  onQueryChange?: (query: string) => void;
  /**
   * The unit a product created in the search starts in. None by default: a
   * product keeps its unit once it has stock, so the reader picks it. A caller
   * whose output is counted passes pieces.
   */
  defaultUomSymbol?: string | null;
  /**
   * Creates a product from the typed name and unit. A sheet that may be
   * abandoned stages it instead, so leaving creates nothing. `null` offers no
   * creating.
   */
  createProduct?:
    ((name: string, uomId: string) => Promise<ProductOption>) | null;
}

/** How many products the list shows. */
const SHOWN = 10;
/** The search endpoint's own limit. */
const SEARCH_MOST = 50;

/**
 * The shared quick-create search on the maker's endpoints, marking products
 * that have a formula and leaving out the recipe's own output.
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
          // Products with a formula come first ("Smoked bacon" above "Pork
          // belly"). Ranked among as many matches as the search gives, or a
          // common word would leave them out of the ten shown.
          const products = (
            await makerProductsApi.search(
              query,
              formulaBadge ? SEARCH_MOST : SHOWN,
            )
          ).filter(
            (product) => product.product_template_id !== excludeTemplateId,
          );
          if (!formulaBadge) return products;
          // The very name typed stays first: cut from the list, it would be
          // offered as a new product again.
          const rank = (p: ProductOption) => {
            if (p.name.trim().toLowerCase() === query.toLowerCase()) return 0;
            return formulaIds.has(p.product_template_id) ? 1 : 2;
          };
          return products.sort((a, b) => rank(a) - rank(b)).slice(0, SHOWN);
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
      {/* A product without the badge reads as one without a formula, which
          invites writing a second one. */}
      {formulasFailed && (
        <InlineQueryError
          error={formulasError}
          onRetry={() => void refetchFormulas()}
        />
      )}
    </div>
  );
}
