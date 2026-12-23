import { useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import { useCartonCode } from "./cartonCode";
import { findScannedProduct, type ScannedProduct } from "./findScannedProduct";
import {
  isTakenIn,
  lineForProduct,
  type ReceiveDraftLine,
  type RowPatch,
  type ScannedLot,
} from "./receiveDraft";

/** The goods on the sheet: the order's rows, and what came beside them. */
export interface PhoneGoods {
  lines: ReceiveDraftLine[];
  scanRef: RefObject<HTMLInputElement>;
  /** Puts a product on the sheet and says which row it is on. */
  onSelect: (
    product: ProductSearchResult,
    lot?: ScannedLot,
  ) => { focusKey: string; added: boolean };
  onUpdate: (key: string, patch: RowPatch) => void;
  onRemove: (key: string) => void;
}

/** What the last code, or the last name picked, came to. */
export type GoodsAnswer =
  | { kind: "line"; line: ReceiveDraftLine; added: boolean | null }
  | { kind: "onOrder"; name: string }
  | { kind: "unknown"; found: ScannedProduct }
  | { kind: "carton"; code: string };

type KeptAnswer =
  | { kind: "line"; key: string; added: boolean | null }
  | Extract<GoodsAnswer, { kind: "onOrder" | "unknown" }>;

/**
 * The goods a phone takes in, one code after another, and the answer to the
 * last of them.
 *
 * Codes wait for each other: a camera does not wait for the catalogue, and a
 * code read during a slow lookup is neither lost nor answered out of order.
 */
export function useScannedGoods(goods: PhoneGoods) {
  const { t } = useTranslation("warehouse");
  const [answer, setAnswer] = useState<KeptAnswer | null>(null);
  const [waiting, setWaiting] = useState(0);
  // A product being named: a code read meanwhile would take the name with it.
  const naming = useRef(false);

  const { carton, keepCarton, dropCarton, selectProduct } = useCartonCode(
    (product, lot) => {
      naming.current = false;
      // The order's own rows are counted on the session, which would expect a
      // product twice if one of them were added here again.
      const ordered = lineForProduct(
        goods.lines.filter((line) => !isTakenIn(line)),
        product,
      );
      if (ordered) {
        setAnswer({ kind: "onOrder", name: ordered.name });
        return;
      }
      const { focusKey, added } = goods.onSelect(product, lot);
      setAnswer({ kind: "line", key: focusKey, added });
    },
  );

  const takeCarton = (found: ScannedProduct) => {
    setAnswer(null);
    keepCarton(found);
  };

  const latest = useRef({ selectProduct, takeCarton });
  latest.current = { selectProduct, takeCarton };
  const queue = useRef(Promise.resolve());
  const read = (code: string) => {
    if (naming.current) return;
    setWaiting((count) => count + 1);
    queue.current = queue.current.then(async () => {
      try {
        const found = await findScannedProduct(code);
        if (naming.current) return;
        if (found.product) {
          latest.current.selectProduct(found.product, found.lot);
        } else if (found.carton) latest.current.takeCarton(found);
        else setAnswer({ kind: "unknown", found });
      } catch (error) {
        toast.error(extractApiError(error, t("scan.error")));
      } finally {
        setWaiting((count) => count - 1);
      }
    });
  };

  const skip = () => {
    naming.current = false;
    // Under a code nobody knows the carton still waits for its product.
    if (answer) setAnswer(null);
    else dropCarton();
  };

  const line =
    answer?.kind === "line"
      ? goods.lines.find((row) => row.key === answer.key)
      : undefined;
  let shown: GoodsAnswer | null = null;
  if (answer && answer.kind !== "line") shown = answer;
  else if (carton) shown = { kind: "carton", code: carton.code };
  else if (answer && line) shown = { kind: "line", line, added: answer.added };

  return {
    answer: shown,
    searching: waiting > 0,
    read,
    select: selectProduct,
    takeCarton,
    skip,
    /** Opens a row of the list for correcting. */
    edit: (key: string) => setAnswer({ kind: "line", key, added: null }),
    clear: () => {
      naming.current = false;
      setAnswer(null);
      dropCarton();
    },
    onNaming: (busy: boolean) => {
      naming.current = busy;
    },
  };
}

export type GoodsScanning = ReturnType<typeof useScannedGoods>;
