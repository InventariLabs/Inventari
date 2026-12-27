import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ImportWizardSheet } from "@/components/import/ImportWizardSheet";
import type { MappingField } from "@/components/import/types";
import { useLocationOffer, useOrganizationCurrency } from "@/module-sdk";
import { LocationField } from "@/modules/warehouse/components/LocationField";
import { documentsApi } from "@/modules/warehouse/api/documents";
import { useImportOpeningStock } from "@/modules/warehouse/hooks/useDocuments";
import type { OpeningStockImportResponse } from "@/modules/warehouse/types";
import {
  OPENING_STOCK_FIELDS,
  suggestOpeningStockMapping,
} from "./openingStockMapping";

interface Props {
  onClose: () => void;
}

/** Label key per column the importer reads, shared with the line import. */
const LABEL_KEYS: Record<(typeof OPENING_STOCK_FIELDS)[number], string> = {
  name: "import.name",
  sku: "import.sku",
  barcode: "import.barcode",
  quantity: "import.quantity",
  uom_symbol: "import.uom",
  unit_price: "import.unitPrice",
  batch_number: "import.batchNumber",
  expiry_date: "import.expiryDate",
};

/**
 * A whole stock sheet becomes one draft receipt flagged as opening stock, to
 * review and post; every price then lands in the cost layers.
 */
export default function OpeningStockImportModal({ onClose }: Props) {
  const { t } = useTranslation(["warehouse", "common"]);
  const navigate = useNavigate();
  const importMutation = useImportOpeningStock();
  const [targetLocationId, setTargetLocationId] = useState("");
  // Goods going into a module's location are that module's workflow, so only
  // stock places are offered. Read up front are their count and the first two;
  // the picker searches the rest on the server.
  const { total: placeCount, first: firstPlaces } = useLocationOffer({
    purpose: "stock",
  });
  // A single eligible place is no decision, so the field holds it as soon as
  // the answer arrives, as other stock flows' pickers do. Emptied, it fills
  // again: the goods have nowhere else to go.
  useEffect(() => {
    if (placeCount !== 1 || targetLocationId) return;
    setTargetLocationId(firstPlaces[0].id);
  }, [placeCount, firstPlaces, targetLocationId]);

  // A cell carries no currency, so the column says which one its prices are
  // stored in.
  const currency = useOrganizationCurrency();
  const fields: MappingField[] = OPENING_STOCK_FIELDS.map((key) => ({
    key,
    label:
      key === "unit_price" && currency
        ? `${t(LABEL_KEYS[key])} (${currency})`
        : t(LABEL_KEYS[key]),
    required: key === "name",
    date: key === "expiry_date",
  }));

  const openDraft = (id: string) => {
    onClose();
    navigate(`/warehouse/documents/${id}`);
  };

  return (
    <ImportWizardSheet<OpeningStockImportResponse>
      onClose={onClose}
      title={t("openingStock.title")}
      formats={t("openingStock.formats")}
      fields={fields}
      requiredField="name"
      canRun={targetLocationId !== ""}
      analyze={(file) => documentsApi.analyzeImportSheet(file)}
      suggest={suggestOpeningStockMapping}
      run={(file, mapping) =>
        importMutation.mutateAsync({ file, mapping, targetLocationId })
      }
      texts={{
        analyzeFailed: t("import.analyzeError"),
        importFailed: t("openingStock.failed"),
        wait: t("openingStock.pleaseWait"),
        added: (count) => t("openingStock.added", { count }),
        closeAndView: t("common:actions.close"),
      }}
      mappingExtras={() => (
        <div className="px-2 space-y-4">
          <p className="text-sm text-on-secondary">{t("openingStock.note")}</p>
          <div className="max-w-md">
            <LocationField
              label={t("openingStock.targetLocation")}
              creatable
              required
              title={t("openingStock.targetLocation")}
              value={targetLocationId}
              onChange={setTargetLocationId}
              placeholder={t("openingStock.targetLocationPlaceholder")}
              searchPlaceholder={t("common:actions.search")}
            />
          </div>
        </div>
      )}
      resultExtras={(result) =>
        result.document_id ? (
          <div className="bg-surface p-6 rounded-xl border border-border max-w-md mx-auto space-y-3">
            <p className="text-sm text-on">
              {t("openingStock.draftReady", { number: result.number })}
            </p>
            {result.stubs_created > 0 && (
              <p className="text-xs text-on-secondary">
                {t("openingStock.stubsCreated", {
                  count: result.stubs_created,
                })}
              </p>
            )}
            <Button
              onClick={() => openDraft(result.document_id as string)}
              rightIcon={<ArrowRight size={16} />}
            >
              {t("openingStock.openDraft")}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-on-secondary max-w-md mx-auto">
            {t("openingStock.nothingLanded")}
          </p>
        )
      }
    />
  );
}
