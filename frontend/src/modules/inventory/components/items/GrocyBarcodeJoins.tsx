import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import type { components } from "@/module-sdk";

/** How many pairs show before the reader asks for the rest. */
const SHOWN = 10;

interface Props {
  joins: components["schemas"]["ImportBarcodeJoin"][];
  /** Nothing is written yet, so a wrong code can still be corrected. */
  beforeTheMove?: boolean;
}

/** The Grocy products a barcode puts under a product of another name. A wrong
 *  code would add one product's stock to another, so each pair is named. */
export function GrocyBarcodeJoins({ joins, beforeTheMove = false }: Props) {
  const { t } = useTranslation(["items", "common"]);
  const [showAll, setShowAll] = useState(false);
  if (joins.length === 0) return null;
  const shown = showAll ? joins : joins.slice(0, SHOWN);
  return (
    <div>
      <p className="text-[10px] font-medium text-on-muted uppercase tracking-widest mb-1">
        {t("items:import.grocyMove.joinedByBarcode")}
      </p>
      <ul className="text-xs text-on space-y-0.5 break-words">
        {shown.map((join, index) => (
          <li key={index}>
            {join.name} → {join.product}
          </li>
        ))}
      </ul>
      {shown.length < joins.length && (
        <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
          {t("common:actions.showAll")} ({joins.length})
        </Button>
      )}
      {beforeTheMove && (
        <p className="mt-1 text-sm text-on-warning">
          {t("items:import.grocyMove.joinedByBarcodeCheck")}
        </p>
      )}
    </div>
  );
}
