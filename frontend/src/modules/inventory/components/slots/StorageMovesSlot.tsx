/**
 * What moved through this place, on the Storage detail page. A slot,
 * `storage_detail_extra`, since the ledger is Inventory's and the page is Spaces'
 * (backend/AGENTS.md §4).
 */
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import { RecentStockMoves } from "@/modules/inventory/components/moves/RecentStockMoves";
import { recordsMovements } from "@/modules/inventory/constants/movementModules";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";

type Props = { data: SlotDataMap["storage_detail_extra"] };

export default function StorageMovesSlot({ data }: Props) {
  const { t } = useTranslation(["inventory"]);
  const enabledModules = useEnabledModulesOptional();

  // Nothing writes movements here, so the section would only be an empty state.
  if (!recordsMovements(enabledModules)) return null;

  return (
    <section>
      {/* The list above counts records, the shelves stock: a link rather than a
          second table, which would read as a contradiction. */}
      <p className="mb-4 px-1">
        <Link
          to={`/inventory/stock?location=${data.storageId}`}
          className="inline-flex items-center gap-1 text-sm font-medium text-on-primary hover:underline"
        >
          {t("inventory:stock.seeForLocation")}
          <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </p>
      <h2 className="text-sm md:text-lg font-semibold text-on mb-4 px-1">
        {t("inventory:moves.locationHeading")}
      </h2>
      <RecentStockMoves
        filters={{ location_id: data.storageId }}
        caption={t("inventory:moves.locationCaption")}
        seeAll={{
          to: `/inventory/moves?location=${data.storageId}`,
          label: t("inventory:moves.seeFullLedger"),
        }}
        emptyTitle={t("inventory:moves.empty.locationTitle")}
        emptyDescription={t("inventory:moves.empty.locationDescription")}
      />
    </section>
  );
}
