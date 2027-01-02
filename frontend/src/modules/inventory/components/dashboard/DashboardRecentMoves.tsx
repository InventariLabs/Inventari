import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/Card";
import { JournalCard, type JournalEntry } from "@/components/ui/JournalCard";
import { QueryFailure } from "@/components/ui/QueryResult";
import { ListHead } from "@/module-sdk";
import { formatRecentMoment } from "@/utils/formatters";
import { moveQuantityText } from "@/modules/inventory/moveWording";
import type { StockMoveRow } from "@/lib/api/stockMoves";
import { useStockMoves } from "@/modules/inventory/hooks/useStockMoves";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import { recordsMovements } from "@/modules/inventory/constants/movementModules";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import { useRelocationReading } from "@/modules/inventory/moveRelocation";
import { readMoveRoute } from "@/modules/inventory/moveRoute";

/** How many moves the overview shows; the journal holds the rest. */
export const RECENT_MOVES_LIMIT = 5;

/**
 * The phrase for goods that appeared on a shelf: a corrected number or a cooking return
 * is not a "received" delivery.
 */
function inboundPhrase(
  move: StockMoveRow,
  t: TFunction,
  quantity: string,
  to: string,
): string {
  if (move.reference_type === "item")
    return t("common:dashboard.journal.inByHand", { quantity, to });
  if (move.reference_type === "import")
    return t("common:dashboard.journal.inByImport", { quantity, to });
  if (move.reference_type === "item_restore")
    return t("common:dashboard.journal.restored", { quantity, to });
  if (move.reference_type === "recipe_picking")
    return t("common:dashboard.journal.cookingIn", { quantity, to });
  return t("common:dashboard.journal.in", { quantity, to });
}

/**
 * The phrase for goods that left: cooking and a deleted record say so rather than
 * "issued".
 */
function outboundPhrase(
  move: StockMoveRow,
  t: TFunction,
  quantity: string,
  from: string,
): string {
  if (move.reference_type === "recipe_picking")
    return t("common:dashboard.journal.cookingOut", { quantity, from });
  if (move.reference_type === "item_deletion")
    return t("common:dashboard.journal.deleted", { quantity, from });
  return t("common:dashboard.journal.out", { quantity, from });
}

/**
 * One ledger row as a journal sentence. Direction follows the pair of locations, as in
 * the ledger's direction filter: no origin came in, no destination left, both moved
 * inside. A physical location move names the same shelf on both ends, so it reads the
 * paths the location left and reached.
 */
function moveJournalEntry(
  move: StockMoveRow,
  t: TFunction,
  placeName: ReturnType<typeof useStorageLocationLabels>,
  relocation: ReturnType<typeof useRelocationReading>,
): JournalEntry {
  const quantity = moveQuantityText(t, move);
  // The outside is declined by its slot: the "from" form and the "to" form differ.
  const carried = relocation(move);
  const route = readMoveRoute(
    move,
    placeName,
    carried,
    t("inventory:moves.outsideFrom"),
    t("inventory:moves.outsideTo"),
  );
  const at = move.completed_at ?? move.created_at ?? null;

  if (route.kind === "correction") {
    const place = route.place ?? "—";
    return {
      id: move.id,
      tone: "info",
      text: (
        <>
          <strong>{move.product_name ?? "—"}</strong>{" "}
          {t("common:dashboard.journal.corrected", {
            quantity: `${route.sign}${quantity}`,
            location: place,
          })}
        </>
      ),
      timeLabel: formatRecentMoment(at),
      dateTime: at ?? undefined,
    };
  }

  const from = route.from.name ?? route.from.outside;
  const to = route.to.name ?? route.to.outside;

  const [tone, phrase]: [JournalEntry["tone"], string] = !move.from_location_id
    ? ["success", inboundPhrase(move, t, quantity, to)]
    : !move.to_location_id
      ? ["warning", outboundPhrase(move, t, quantity, from)]
      : ["info", t("common:dashboard.journal.moved", { quantity, from, to })];

  return {
    id: move.id,
    tone,
    text: (
      <>
        <strong>{move.product_name ?? "—"}</strong> {phrase}
      </>
    ),
    timeLabel: formatRecentMoment(at),
    dateTime: at ?? undefined,
  };
}

/**
 * The last few moves of the ledger, on the inventory overview. With `headOutside` the
 * heading and the journal's link stand over the card, as over the other lists of a
 * phone's start page.
 */
export function DashboardRecentMoves({
  headOutside = false,
}: {
  headOutside?: boolean;
}) {
  const { t } = useTranslation(["common", "inventory"]);
  // Same scope as the products list: a laptop received into the equipment module is not
  // a move here.
  const excludeModuleContexts = !useShowModuleData();
  // The navigation hides the journal unless a module reads the ledger; do not link to
  // it then.
  const hasJournal = recordsMovements(useEnabledModulesOptional());
  const { data, isLoading, isError, error, refetch } = useStockMoves({
    limit: RECENT_MOVES_LIMIT,
    exclude_module_contexts: excludeModuleContexts,
  });

  // Named by path: two warehouses can each have a "Shelf 1".
  const placeName = useStorageLocationLabels(
    (data?.items ?? []).flatMap((move) => [
      move.from_location_id,
      move.to_location_id,
    ]),
  );
  const relocation = useRelocationReading();

  const title = t("common:dashboard.journal.title");
  const link = hasJournal
    ? {
        linkLabel: t("common:dashboard.journal.link"),
        linkHref: "/inventory/moves",
      }
    : {};
  const card = isError ? (
    <Card className="p-4 sm:p-5">
      <QueryFailure error={error} onRetry={() => void refetch()} />
    </Card>
  ) : (
    <JournalCard
      {...(headOutside ? {} : { title, ...link })}
      entries={(data?.items ?? []).map((move) =>
        moveJournalEntry(move, t, placeName, relocation),
      )}
      loading={isLoading}
      empty={{
        text: t("common:dashboard.journal.empty"),
        linkLabel: t("common:dashboard.journal.emptyLink"),
        linkHref: "/inventory/items",
      }}
    />
  );
  if (!headOutside) return card;
  return (
    <section className="space-y-2">
      <ListHead title={title} {...link} />
      {card}
    </section>
  );
}
