import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import {
  awaitsAPerson,
  lineHasNoProduct,
} from "@/modules/warehouse/lib/preparedReceipt";
import type {
  DocumentLine,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/** Marks the line of a prepared receipt whose product nobody has named. */
export function UnmatchedLineBadge({
  document,
  line,
}: {
  document: WarehouseDocument;
  line: DocumentLine;
}) {
  const { t } = useTranslation("warehouse");
  if (!awaitsAPerson(document) || !lineHasNoProduct(line)) return null;
  return (
    <div className="mt-1">
      <Badge variant="warning">{t("preparedReceipt.noProduct")}</Badge>
    </div>
  );
}
