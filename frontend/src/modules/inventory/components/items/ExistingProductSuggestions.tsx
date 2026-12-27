import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { useDebounce } from "@/module-sdk";
import { queryKeys } from "@/hooks/queries/keys";
import { productTemplatesApi } from "@/lib/api/productTemplates";

/** How long the form waits after the last keystroke before asking. */
const SUGGESTION_DELAY_MS = 400;
const SUGGESTION_LIMIT = 5;

interface Props {
  /** The name as typed into the form. */
  name: string;
  /** Put an existing product's exact name into the form. */
  onPick: (name: string) => void;
}

/**
 * Existing products whose name contains what is typed, offered under the name field.
 * The save attaches to a product only on its exact name ("Wax" beside "Soy wax" makes a
 * second one), so picking writes the exact name.
 */
export default function ExistingProductSuggestions({ name, onPick }: Props) {
  const { t } = useTranslation("items");
  const typed = useDebounce(name.trim(), SUGGESTION_DELAY_MS);
  const { data, isError } = useQuery({
    queryKey: queryKeys.inventory.productNameSuggestions(typed),
    enabled: typed.length >= 2,
    staleTime: 60_000,
    queryFn: () => productTemplatesApi.search(typed, SUGGESTION_LIMIT),
  });

  const lowered = typed.toLowerCase();
  // The exact name is the match the save already makes: nothing to offer.
  const others = (data ?? []).filter(
    (product) => product.name.trim().toLowerCase() !== lowered,
  );
  // A hint that could not be fetched is just omitted: the save still attaches by exact
  // name.
  const offered = !isError && typed.length >= 2 && others.length > 0;

  // The live region is always in the page: one added together with its text is not
  // reliably announced.
  return (
    <div role="status" aria-live="polite">
      {offered && (
        <div
          className="flex flex-wrap items-center gap-1.5"
          data-testid="items-existing-products"
        >
          <span className="text-xs text-on-muted">
            {t("form.existingProducts")}
          </span>
          {others.map((product) => (
            <Button
              key={product.id}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onPick(product.name)}
            >
              {product.name}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
