/**
 * What this document did to stock — contributed to the Document detail page.
 *
 * The lines say what was expected and what was done, and this slot adds where
 * the goods went and which batch they came out of. Both facts are in the
 * ledger, keyed by the document.
 */
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/Card";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import type { TranslateFn } from "@/types/i18n";
import { RecentStockMoves } from "@/modules/inventory/components/moves/RecentStockMoves";
import { recordsMovements } from "@/modules/inventory/constants/movementModules";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";

/** States in which nothing can have moved yet, so there is nothing to say. */
const BEFORE_ANY_MOVEMENT = ["DRAFT", "PENDING_APPROVAL"];

/**
 * What the card says with no movement to list. A confirmed document may well
 * read as picked, so it is told that the stock still waits, not that the work
 * was not done.
 */
function emptyText(t: TranslateFn, data: SlotDataMap["document_detail_extra"]) {
  if (data.stockAlreadyApplied) {
    return {
      title: t("inventory:moves.empty.documentTitle"),
      description: t("inventory:moves.empty.documentRecordOnlyDescription"),
    };
  }
  if (data.documentStatus === "CONFIRMED") {
    return {
      title: t("inventory:moves.empty.documentPendingTitle"),
      description: t("inventory:moves.empty.documentPendingDescription"),
    };
  }
  return {
    title: t("inventory:moves.empty.documentTitle"),
    description: t("inventory:moves.empty.documentDescription"),
  };
}

type Props = { data: SlotDataMap["document_detail_extra"] };

export default function DocumentMovesSlot({ data }: Props) {
  const { t } = useTranslation(["inventory"]);
  const enabledModules = useEnabledModulesOptional();

  if (!recordsMovements(enabledModules)) return null;
  if (BEFORE_ANY_MOVEMENT.includes(data.documentStatus)) return null;

  const empty = emptyText(t, data);

  return (
    <Card className="p-4 sm:p-6 space-y-4">
      <h2 className="text-sm md:text-lg font-semibold text-on">
        {t("inventory:moves.documentHeading")}
      </h2>
      <RecentStockMoves
        filters={{ reference_type: "document", reference_id: data.documentId }}
        caption={t("inventory:moves.documentCaption")}
        emptyTitle={empty.title}
        emptyDescription={empty.description}
      />
    </Card>
  );
}
