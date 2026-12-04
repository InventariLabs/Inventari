import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ProductDefinitionSheet } from "@/modules/shared/components/ProductDefinitionSheet";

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
    return (
      <span className="flex-1 min-w-[7rem] truncate text-sm text-on">
        {name}
      </span>
    );
  }
  return (
    <div className="flex-1 min-w-[7rem] flex">
      <Button
        size="content"
        type="button"
        variant="ghost"
        onClick={() => setOpen(true)}
        aria-label={t("productDefinition.edit", { name })}
        className="min-w-11 min-h-11 md:min-h-0 max-w-full justify-start px-0 text-sm font-normal text-on underline decoration-dotted underline-offset-4 hover:bg-transparent"
      >
        <span className="truncate">{name}</span>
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
