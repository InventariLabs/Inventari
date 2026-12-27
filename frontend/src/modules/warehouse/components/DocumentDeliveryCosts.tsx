import { DocumentCostVariancesSection } from "@/modules/warehouse/components/DocumentCostVariancesSection";
import { DocumentExtraCostsSection } from "@/modules/warehouse/components/DocumentExtraCostsSection";

/**
 * What a receipt cost beyond its price: costs added to the value of the goods
 * while it is open, then, once posted, costs recorded as a variance.
 */
export function DocumentDeliveryCosts({ documentId }: { documentId: string }) {
  return (
    <>
      <DocumentExtraCostsSection documentId={documentId} />
      <DocumentCostVariancesSection documentId={documentId} />
    </>
  );
}
