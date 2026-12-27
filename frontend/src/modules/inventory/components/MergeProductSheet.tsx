import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FormSheetFooter } from "@/components/ui/FormSheetFooter";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { productTemplatesApi } from "@/lib/api/productTemplates";
import { extractApiError } from "@/lib/errors";
import { ProductCombobox, type ProductComboboxOption } from "@/module-sdk";
import { useMergeProducts } from "@/modules/inventory/hooks/useItemMutations";

interface MergeProductSheetProps {
  /** The product that stays. */
  productId: string;
  /** Its name as the page shows it. */
  productName: string;
  onClose: () => void;
}

/**
 * Folds another product into the one on the page. The sheet is the confirmation
 * too: nothing can be pressed until it has said, by name, what goes where.
 */
export function MergeProductSheet({
  productId,
  productName,
  onClose,
}: MergeProductSheetProps) {
  const { t } = useTranslation(["items", "common"]);
  const [merged, setMerged] = useState<ProductComboboxOption | null>(null);
  const merge = useMergeProducts();

  // A catalogue product shared by every organization cannot be merged away.
  const search = async (query: string): Promise<ProductComboboxOption[]> =>
    (await productTemplatesApi.search(query))
      .filter((found) => found.id !== productId && found.organization_id)
      .map((found) => ({
        product_template_id: found.id,
        name: found.name,
        brand: found.brand,
        sku: found.sku,
        barcode: found.barcode,
      }));

  const names = { kept: productName, merged: merged?.name };
  // In the order a person would ask.
  const effects = [
    t("merge.effects.stock", names),
    t("merge.effects.codes", names),
    t("merge.effects.settings", names),
    t("merge.effects.reports", names),
  ];

  const handleMerge = () => {
    if (!merged) return;
    merge.mutate(
      { keptId: productId, mergedId: merged.product_template_id },
      {
        onSuccess: () => {
          toast.success(t("merge.done", names));
          onClose();
        },
        onError: (error: unknown) =>
          toast.error(extractApiError(error, t("merge.failed"))),
      },
    );
  };

  return (
    <Sheet
      open
      onClose={onClose}
      zIndex="modal-nested"
      aria-label={t("merge.title")}
    >
      <SheetHeader title={t("merge.title")} onClose={onClose} />
      <SheetBody>
        <div className="space-y-4 p-4 sm:p-6">
          <p className="text-sm text-on-secondary [overflow-wrap:anywhere]">
            {t("merge.intro", names)}
          </p>
          <ProductCombobox
            value={merged}
            onSelect={setMerged}
            onClear={() => setMerged(null)}
            search={search}
            label={t("merge.pick")}
            placeholder={t("merge.pickPlaceholder")}
            testId="merge-product"
            focusOnMount
            renderNoResults={(query) => (
              <p className="p-3 text-sm text-on-muted [overflow-wrap:anywhere]">
                {t("merge.noMatch", { query })}
              </p>
            )}
          />
          {merged && (
            <div
              className="space-y-3 text-sm text-on [overflow-wrap:anywhere]"
              role="status"
              data-testid="merge-effects"
            >
              <ul className="list-disc space-y-1.5 pl-5">
                {effects.map((effect) => (
                  <li key={effect}>{effect}</li>
                ))}
              </ul>
              <p className="font-semibold">{t("merge.noUndo")}</p>
            </div>
          )}
        </div>
      </SheetBody>
      <FormSheetFooter
        isPending={merge.isPending}
        lineCount={0}
        cancelText={t("common:actions.cancel")}
        submitText={t("merge.confirm")}
        submitVariant="danger"
        submitDisabled={!merged}
        onCancel={onClose}
        onSubmit={handleMerge}
      />
    </Sheet>
  );
}
