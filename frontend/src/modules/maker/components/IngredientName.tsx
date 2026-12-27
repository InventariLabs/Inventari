import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { useCanWrite } from "@/hooks/useCanWrite";
import { cn } from "@/lib/utils";
import { ProductDefinitionSheet } from "@/modules/shared/components/ProductDefinitionSheet";

// A phone gives the name the row beside the thumbnail, so the figures go
// under it; a longer name takes a second line.
const NAME_BOX =
  "flex-1 min-w-[7rem] basis-[calc(100%-2.5rem)] sm:basis-0 text-sm text-on break-words";

interface IngredientNameProps {
  templateId: string;
  name: string;
}

/**
 * The product a line takes, by name. For an account that may change products
 * the name opens it: a product made from a line, with nothing on a shelf, is
 * not on the product list to be fixed there.
 */
export function IngredientName({ templateId, name }: IngredientNameProps) {
  const { t } = useTranslation("common");
  const canEdit = useCanWrite("items");
  const [open, setOpen] = useState(false);
  if (!canEdit) {
    return <span className={NAME_BOX}>{name}</span>;
  }
  return (
    <div className={cn(NAME_BOX, "flex")}>
      <Button
        size="content"
        type="button"
        variant="ghost"
        onClick={() => setOpen(true)}
        aria-label={t("productDefinition.edit", { name })}
        className="min-w-touch min-h-touch md:min-h-0 max-w-full justify-start px-0 whitespace-normal text-left text-sm font-normal text-on underline decoration-dotted underline-offset-4 hover:bg-transparent"
      >
        <span className="min-w-0 break-words">{name}</span>
      </Button>
      {open && (
        <ProductDefinitionSheet
          templateId={templateId}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
