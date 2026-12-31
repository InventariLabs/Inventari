import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  createEmptyQuickAddLineDraft,
  type QuickAddLineDraft,
  type ReceiptDraftLine,
} from "@/modules/warehouse/components/documentFormShared";
import { productTemplatesApi } from "@/lib/api/productTemplates";
import { extractApiError } from "@/lib/errors";
import { queryKeys } from "@/hooks/queries/keys";
import { useCanWrite } from "@/hooks/useCanWrite";
import { newUuid } from "@/module-sdk";

/**
 * For receipts, whose lines must name a product: the panel makes it, and the
 * line it was opened from gives way to the one added.
 */
export interface QuickAddCatalogue {
  /** Off for the documents whose lines may stay as typed. */
  namesAProduct: boolean;
  lines: ReceiptDraftLine[];
  replaceLine: (key: string, line: ReceiptDraftLine) => void;
}

function draftToLine(
  draft: QuickAddLineDraft,
  productTemplateId?: string,
): ReceiptDraftLine {
  return {
    _key: newUuid(),
    item_id: draft.item_id,
    product_template_id: productTemplateId,
    name: draft.name,
    brand: draft.brand || undefined,
    barcode: draft.barcode || undefined,
    sku: draft.sku || undefined,
    image_url: draft.image_url,
    quantity: draft.quantity ?? 1,
    uom_id: draft.uom_id,
    batch_number: draft.batch_number,
    serial_number: draft.serial_number || undefined,
    expiry_date: draft.expiry_date,
    notes: draft.notes,
    unit_price: "",
    tax_rate: "",
  };
}

/** The panel describes a product the catalogue does not hold yet. */
function quickAddMakesProduct(draft: QuickAddLineDraft): boolean {
  return !draft.item_id && !draft.product_template_id;
}

/** Whether a scan's answer is about the product the panel describes. */
function describesSameProduct(
  held: QuickAddLineDraft,
  scanned: Partial<QuickAddLineDraft>,
): boolean {
  return (
    (!!scanned.barcode && scanned.barcode === held.barcode) ||
    (!!scanned.product_template_id &&
      scanned.product_template_id === held.product_template_id)
  );
}

/** The quick-add line flow: draft, open/close, submit. */
export function useQuickAddLine(
  appendLine: (line: ReceiptDraftLine) => void,
  receipt?: QuickAddCatalogue,
) {
  const catalogue = receipt?.namesAProduct ? receipt : undefined;
  const { t } = useTranslation(["warehouse", "common"]);
  const queryClient = useQueryClient();
  const canCreateProduct = useCanWrite("items");
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [quickAddDraft, setQuickAddDraft] = useState<QuickAddLineDraft>(
    createEmptyQuickAddLineDraft(),
  );

  // A scan is answered after a lookup, so it reads the panel as it is by then.
  const onPanel = useRef<QuickAddLineDraft | null>(null);
  onPanel.current = quickAddOpen ? quickAddDraft : null;

  const startQuickAdd = useCallback((prefill: Partial<QuickAddLineDraft>) => {
    setQuickAddDraft({
      ...createEmptyQuickAddLineDraft(),
      ...prefill,
    });
    setQuickAddOpen(true);
  }, []);

  // An open panel is not written over: the same product is one more piece,
  // anything else is reported left out. While the product is being made the
  // line is already read, so a count then would be lost.
  const openQuickAdd = useCallback(
    (prefill: Partial<QuickAddLineDraft> = {}) => {
      const held = onPanel.current;
      if (!held) {
        startQuickAdd(prefill);
      } else if (!creating && describesSameProduct(held, prefill)) {
        setQuickAddDraft((current) => ({
          ...current,
          quantity: (current.quantity ?? 0) + 1,
        }));
      } else {
        toast.warning(
          t("warehouse:scan.notTaken", {
            name: prefill.name || prefill.barcode,
            current: held.name || held.barcode,
          }),
        );
      }
    },
    [creating, startQuickAdd, t],
  );

  // What the typed line says carries over: code and brand go to the product,
  // the serial stays on the line.
  const openForTypedLine = (key: string, name: string) => {
    const line = catalogue?.lines.find((candidate) => candidate._key === key);
    startQuickAdd({
      name,
      replaces: key,
      brand: line?.brand ?? "",
      barcode: line?.barcode ?? "",
      sku: line?.sku ?? "",
      serial_number: line?.serial_number ?? "",
      quantity: line?.quantity ?? 1,
      uom_id: line?.uom_id ?? null,
      batch_number: line?.batch_number ?? "",
      expiry_date: line?.expiry_date ?? "",
      notes: line?.notes ?? "",
    });
  };

  const closeQuickAdd = useCallback(() => {
    setQuickAddOpen(false);
    setQuickAddDraft(createEmptyQuickAddLineDraft());
  }, []);

  // The line's product, made now if needed. Undefined when making failed: the
  // panel stays.
  const productFor = async (
    draft: QuickAddLineDraft,
  ): Promise<string | null | undefined> => {
    if (!catalogue || !quickAddMakesProduct(draft)) {
      return draft.product_template_id ?? null;
    }
    if (!draft.uom_id) {
      toast.error(t("common:productQuickCreate.uomRequired"));
      return undefined;
    }
    setCreating(true);
    try {
      const product = await productTemplatesApi.create(
        draft.name.trim(),
        draft.uom_id,
        { brand: draft.brand, barcode: draft.barcode },
      );
      void queryClient.invalidateQueries({
        queryKey: queryKeys.productTemplates.count,
      });
      return product.id;
    } catch (error) {
      toast.error(extractApiError(error, t("common:productQuickCreate.error")));
      return undefined;
    } finally {
      setCreating(false);
    }
  };

  const handleQuickAddSubmit = async () => {
    if (!quickAddDraft.name.trim()) {
      toast.error(t("common:validation.nameRequired"));
      return;
    }

    // An emptied quantity is not a silent single piece.
    if (quickAddDraft.quantity === null) {
      toast.error(t("common:validation.quantityRequired"));
      return;
    }

    const productTemplateId = await productFor(quickAddDraft);
    if (productTemplateId === undefined) return;
    const line = draftToLine(quickAddDraft, productTemplateId ?? undefined);
    if (catalogue && quickAddDraft.replaces) {
      catalogue.replaceLine(quickAddDraft.replaces, line);
    } else {
      appendLine(line);
    }
    toast.success(t("warehouse:lines.addedOne", { name: quickAddDraft.name }));
    closeQuickAdd();
  };

  return {
    quickAddOpen,
    quickAddDraft,
    setQuickAddDraft,
    openQuickAdd,
    openForTypedLine: catalogue ? openForTypedLine : undefined,
    closeQuickAdd,
    handleQuickAddSubmit,
    // The panel's half of the line editor's props, wired once here.
    editorProps: {
      quickAddOpen,
      quickAddValue: quickAddDraft,
      quickAddMakesProduct:
        Boolean(catalogue) && quickAddMakesProduct(quickAddDraft),
      quickAddCreating: creating,
      onQuickAddChange: (updates: Partial<QuickAddLineDraft>) =>
        setQuickAddDraft((current) => ({ ...current, ...updates })),
      onQuickAddSubmit: () => void handleQuickAddSubmit(),
      onQuickAddCancel: closeQuickAdd,
      onCreateProduct:
        catalogue && canCreateProduct ? openForTypedLine : undefined,
    },
  };
}
