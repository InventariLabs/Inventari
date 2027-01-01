import { Button } from "@/components/ui/Button";
import type { LineItemSearchScope } from "./types";

/**
 * Where a product the chosen place does not hold stands, and the way to another
 * place. Information, not options: a line for such a product could not be
 * carried out.
 */
export function SearchElsewhere({
  scope,
  onChange,
}: {
  scope: LineItemSearchScope;
  onChange: () => void;
}) {
  if (scope.elsewhere.length === 0) return null;
  return (
    <>
      <ul className="space-y-1 text-sm text-on">
        {scope.elsewhere.map((product, idx) => (
          <li
            key={product.item_id ?? product.product_template_id ?? idx}
            className="break-words"
          >
            <span className="font-medium">{product.name}</span>
            {product.location_name && (
              <span className="text-on-secondary">
                {" — "}
                <span>{scope.elsewhereLabel(product.location_name)}</span>
              </span>
            )}
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="mt-1"
        onClick={onChange}
      >
        {scope.changeLabel}
      </Button>
    </>
  );
}
