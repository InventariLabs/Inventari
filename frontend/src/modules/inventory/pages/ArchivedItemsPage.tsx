import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { categoryLabel } from "@/lib/i18nHelpers";
import { useNavigate } from "react-router-dom";
import { Archive, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import LoadingSpinner from "@/components/LoadingSpinner";
import {
  Pagination,
  PHONE_QUERY,
  PhoneList,
  PhoneListTop,
  Switch,
  TableOrCards,
  useAllowPermanentDelete,
  useCanPurge,
  useMediaQuery,
} from "@/module-sdk";
import { ArchivedItemPhoneRow } from "@/modules/inventory/components/items/ArchivedItemPhoneRow";
import { ItemsSortSelect } from "@/modules/inventory/components/items/ItemsSortSelect";
import { HeldItemsHeaderActions } from "./ItemsPage/ItemsHeaderActions";
import { Textarea } from "@/components/ui/Textarea";
import { Table, Th } from "@/module-sdk";
import { QueryResult } from "@/components/ui/QueryResult";
import {
  useRestoreItem,
  usePurgeItem,
} from "@/modules/inventory/hooks/useItemMutations";
import { useArchivedItems } from "@/modules/inventory/hooks/useItems";
import { archivedReasonLabel } from "@/modules/shared/lib/archiveReasons";
import { PurgeOffHint } from "@/modules/shared/components/PurgeOffHint";
import { useArchiveTabs } from "@/hooks/useArchiveTabs";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useFilteredList } from "@/hooks/useFilteredList";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import { useLocationsById } from "@/module-sdk";
import { formatDate, getStorageLocationPath } from "@/utils/helpers";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import type { ArchivedItem } from "@/types";

const PAGE_SIZE = 50;

/** The product list's own cell geometry, so the two tables read as one table
 *  showing the same records in two states. */
const bodyCell = "px-4 py-2 align-middle border-b border-border";

const REASON_COLORS: Record<string, string> = {
  USED: "bg-primary-100 text-primary-800",
  DISPOSED: "bg-red-100 text-red-800",
  EXPIRED: "bg-amber-100 text-amber-800",
  DAMAGED: "bg-red-100 text-red-800",
  LOST: "bg-surface-raised text-on",
  RETIRED: "bg-purple-100 text-purple-800",
  TEST_DATA: "bg-teal-100 text-teal-800",
  OTHER: "bg-gray-100 text-gray-700",
  // Written by module flows (equipment register, storage archive) rather
  // than by a person naming a reason — a neutral state, not a judgement.
  ARCHIVED: "bg-surface-raised text-on",
};

/** Normalize the DB ``deletion_reason`` (lowercase in requests, UPPERCASE
 *  in locale keys) to the UPPERCASE key form. */
function reasonKey(reason: string): string {
  return reason.toUpperCase();
}

/** Why the record was archived: a chip, or the plain word when nothing was
 *  stored. */
function ArchivedReason({ reason }: { reason?: string | null }) {
  const { t } = useTranslation("items");
  if (!reason) {
    return (
      <span className="text-on-muted">{archivedReasonLabel(t, null)}</span>
    );
  }
  // A reason the catalogue does not know is shown as written, up to a whole
  // sentence from an API client: the chip wraps, or it widens the table and
  // takes Restore off a phone screen.
  return (
    <Badge
      className={cn(
        "whitespace-normal [overflow-wrap:anywhere]",
        REASON_COLORS[reasonKey(reason)] ?? REASON_COLORS.OTHER,
      )}
    >
      {archivedReasonLabel(t, reason)}
    </Badge>
  );
}

/** The product's name and, under it, what was written when it was deleted.
 *  The archive is where restoring or purging is decided, so the note from the
 *  delete dialog is read here. */
function ArchivedNameCell({
  name,
  note,
}: {
  name: string;
  note?: string | null;
}) {
  const { t } = useTranslation("items");
  return (
    <>
      <span className="text-sm font-semibold text-on block truncate">
        {name}
      </span>
      {note && (
        <span className="mt-0.5 block text-xs text-on-secondary [overflow-wrap:anywhere]">
          <span className="font-medium">{t("archivedNoteLabel")}:</span> {note}
        </span>
      )}
    </>
  );
}

/** One page of the archive and the bar that turns it. The archive only grows,
 *  so the server pages it by the last row seen: the next page is asked for
 *  with the cursor the page on screen carried, and a new question (the
 *  phrase, the module-data policy) starts again from its first page. */
function useArchivePage(
  paging: ReturnType<typeof useFilteredList>,
  excludeModuleContexts: boolean,
) {
  const archivedQuery = useArchivedItems({
    search: paging.search || undefined,
    exclude_module_contexts: excludeModuleContexts,
    limit: PAGE_SIZE,
    cursor: paging.cursor,
  });
  const page = archivedQuery.data;
  return {
    archivedQuery,
    pagination: {
      skip: paging.page * PAGE_SIZE,
      limit: PAGE_SIZE,
      total: page?.total ?? 0,
      // The archive only grows, so its first page counts only so far.
      totalCapped: page?.total_capped ?? false,
      keyset: {
        rows: page?.items?.length ?? 0,
        hasNext: Boolean(page?.next_cursor),
      },
      onPrev: paging.goPrev,
      // The cursor on screen belongs to the page it came with; while the next
      // page loads the old rows are still shown, and their cursor must not be
      // taken for the new page's.
      onNext: () => {
        if (!archivedQuery.isPlaceholderData) paging.goNext(page?.next_cursor);
      },
    },
  };
}

export default function ArchivedItemsPage() {
  const navigate = useNavigate();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const { t } = useTranslation(["items", "common"]);
  const { setHeader } = useModulePageHeader();
  // The same debounced search the active list runs on — the phrase goes to
  // the server, so a match on a later page answers.
  const f = useFilteredList({}, { searchDebounceMs: 400, limit: PAGE_SIZE });
  // The archive is the active list in another state, so it follows the same
  // module-data policy — a restore is confirmed on the tab the row reappears
  // on, and two tabs of one screen must describe one population.
  const excludeModuleContexts = !useShowModuleData();
  const { archivedQuery, pagination } = useArchivePage(
    f,
    excludeModuleContexts,
  );
  const items = archivedQuery.data?.items ?? [];
  const { byId: places, isLoading: placesLoading } = useLocationsById(
    items.map((item) => item.location_id),
  );
  const locationList = useMemo(() => [...places.values()], [places]);
  const placeText = (item: ArchivedItem) => {
    if (!item.location_id) return "—";
    const storage = places.get(item.location_id);
    if (!storage) return placesLoading ? "" : t("items:unknown");
    return (
      getStorageLocationPath(
        storage,
        item.shelf_location ?? undefined,
        undefined,
        locationList,
      ) || "—"
    );
  };
  const quantityText = (item: ArchivedItem) =>
    formatQuantityLocalized(t, item.quantity, item.uom_symbol);
  const restoreMutation = useRestoreItem();
  const purgeMutation = usePurgeItem();
  // The organization's policy and this account's rights are two questions
  // (`usePermanentDelete`); Restore needs `items:write` as well.
  const allowPermanentDelete = useAllowPermanentDelete();
  const canRestore = useCanWrite("items");
  const canPurge = useCanPurge();
  const showActions = canRestore || canPurge;

  const [purgeTarget, setPurgeTarget] = useState<string | null>(null);
  const [purgeReason, setPurgeReason] = useState("");
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);

  const askToPurge = (itemId: string) => {
    setPurgeTarget(itemId);
    setPurgeReason("");
  };

  const handleRestore = (itemId: string) => {
    restoreMutation.mutate(itemId, {
      onSuccess: () => {
        toast.success(t("items:itemRestored"));
        setRestoreTarget(null);
      },
    });
  };

  const handlePurge = (itemId: string) => {
    purgeMutation.mutate(
      { itemId, reason: purgeReason.trim() || undefined },
      {
        onSuccess: () => {
          toast.success(t("items:itemPurged"));
          setPurgeTarget(null);
          setPurgeReason("");
        },
      },
    );
  };

  const restoreItem = items?.find((i) => i.id === restoreTarget);

  // The same pair of tabs the active list carries — the archive is that list
  // in another state, and the way back has to be where the way in was.
  const archiveTabs = useArchiveTabs("archived", (tab) => {
    if (tab === "active") navigate("/inventory/items");
  });

  // The archive is no longer a tab in the module's navigation, so the shell
  // has no nav item to read a title from — the page names itself.
  // The line under the title and the list's buttons, unseen, keep the header
  // as tall as the list's, so the tabs under it stay where they were.
  useEffect(() => {
    setHeader({
      title: t("items:archivedItems"),
      subtitle: t("items:subtitle"),
      backTo: "/inventory/items",
      actions: <HeldItemsHeaderActions canWrite={canRestore} />,
    });
  }, [setHeader, t, canRestore]);

  const search = {
    value: f.searchInput,
    onChange: f.setSearchInput,
    placeholder: t("items:archivedSearchPlaceholder"),
  };
  // Used-up products are in the active list, so the switch leads there.
  const usedUp = {
    key: "used_up",
    label: t("items:showUsedUp"),
    active: false,
    onToggle: () => navigate("/inventory/items?filter=used-up"),
  };

  return (
    <div className="space-y-2 md:space-y-6">
      <ReadOnlyNotice module="items" permission="items:write" />
      {/* The search stays while the archive loads and over an empty one, and
          the active list's filter and sort keep their room unseen: the tabs
          stand in the same place on both pages, whatever the lists hold. */}
      {isPhone ? (
        <PhoneListTop
          search={search}
          summary={
            archivedQuery.data &&
            `${
              pagination.totalCapped
                ? t("common:pagination.moreThan", { count: pagination.total })
                : pagination.total
            } ${t("items:recordsCount", { count: pagination.total })}`
          }
          sheet={{
            activeCount: 1,
            onClear: () => navigate("/inventory/items"),
            children: (
              <>
                <ListControlBar primaryTabs={archiveTabs} />
                <Switch
                  label={usedUp.label}
                  checked={usedUp.active}
                  onCheckedChange={usedUp.onToggle}
                />
              </>
            ),
          }}
        />
      ) : (
        <ListControlBar
          primaryTabs={archiveTabs}
          search={search}
          filterButton={{ activeCount: 0, onClick: () => {}, held: true }}
          secondaryFilters={[usedUp]}
          primaryAction={<ItemsSortSelect held />}
        />
      )}
      {showActions && <PurgeOffHint />}
      <QueryResult
        query={archivedQuery}
        loadingFallback={
          <div className="flex items-center justify-center h-64">
            <LoadingSpinner />
          </div>
        }
      >
        {(data) => {
          // The server narrows the archive; what came back is what shows.
          const archivedItems = data?.items ?? [];
          if (f.search && archivedItems.length === 0) {
            return (
              <EmptyState
                icon={Archive}
                title={t("items:archivedNoMatches")}
                description={t("items:archivedNoMatchesDesc")}
                primaryAction={
                  <Button variant="link" onClick={() => f.setSearchInput("")}>
                    {t("common:actions.clear")}
                  </Button>
                }
              />
            );
          }
          if (archivedItems.length === 0) {
            return (
              <EmptyState
                icon={Archive}
                title={t("items:noArchivedItems")}
                description={
                  // The sentence names only what this account can do here:
                  // permanent removal is an organization setting, off by
                  // default (the line above the list says where it is), and
                  // an account that may not write products has neither.
                  !canRestore
                    ? t("items:noArchivedItemsDescViewOnly")
                    : allowPermanentDelete
                      ? t("items:noArchivedItemsDesc")
                      : t("items:noArchivedItemsDescRestoreOnly")
                }
                primaryAction={
                  <Button
                    variant="link"
                    onClick={() => navigate("/inventory/items")}
                  >
                    {t("items:backToActiveItems")}
                  </Button>
                }
              />
            );
          }
          /* The archive is a list of records, so it is a `<table>` (§14.1) —
             and the same table the product list is, since it is the same
             records in another state. It was a stack of `div` rows with the
             values unlabelled, and its actions were the only labelled buttons
             on any list in the product. */
          return (
            <TableOrCards
              cards={
                <PhoneList data-testid="archived-phone-list">
                  {archivedItems.map((item) => (
                    <ArchivedItemPhoneRow
                      key={item.id}
                      item={item}
                      quantityText={quantityText(item)}
                      placeText={placeText(item)}
                      busy={
                        restoreMutation.isPending || purgeMutation.isPending
                      }
                      onRestore={
                        canRestore ? () => setRestoreTarget(item.id) : undefined
                      }
                      onPurge={canPurge ? () => askToPurge(item.id) : undefined}
                    />
                  ))}
                </PhoneList>
              }
              table={
                <div className="overflow-x-auto">
                  <Table caption={t("items:archivedItems")}>
                    <thead>
                      <tr>
                        <Th>{t("items:table.product")}</Th>
                        <Th>{t("items:table.category")}</Th>
                        <Th>{t("items:table.quantity")}</Th>
                        <Th>{t("items:table.location")}</Th>
                        <Th>{t("items:archivedReasonLabel")}</Th>
                        <Th>{t("items:archivedDeletedAtLabel")}</Th>
                        {showActions && (
                          <Th className="text-right">
                            {t("items:table.actions")}
                          </Th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {archivedItems.map((item) => (
                        <tr key={item.id} className="group">
                          <td className={bodyCell}>
                            <ArchivedNameCell
                              name={item.name}
                              note={item.deletion_notes}
                            />
                          </td>
                          <td className={cn(bodyCell, "text-on-secondary")}>
                            {item.category
                              ? categoryLabel(
                                  t,
                                  item.category.code,
                                  item.category.name,
                                )
                              : "—"}
                          </td>
                          <td
                            className={cn(
                              bodyCell,
                              "text-on-secondary tabular-nums",
                            )}
                          >
                            {quantityText(item)}
                          </td>
                          <td className={cn(bodyCell, "text-on-secondary")}>
                            {placeText(item)}
                          </td>
                          <td className={bodyCell}>
                            <ArchivedReason reason={item.deletion_reason} />
                          </td>
                          <td
                            className={cn(
                              bodyCell,
                              "text-on-secondary tabular-nums",
                            )}
                          >
                            {item.deleted_at
                              ? formatDate(item.deleted_at)
                              : "—"}
                          </td>
                          {showActions && (
                            <td className={bodyCell}>
                              {/* Two icons, the shape every other list uses. Each
                            carries `aria-label` and `title` with the same
                            words (§11.4), and the destructive one is divided
                            off and coloured at rest (§2.13a). */}
                              <div className="flex items-center justify-end gap-1">
                                {canRestore && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => setRestoreTarget(item.id)}
                                    disabled={restoreMutation.isPending}
                                    aria-label={t("items:restoreItemNamed", {
                                      name: item.name,
                                    })}
                                    title={t("items:restoreItemNamed", {
                                      name: item.name,
                                    })}
                                  >
                                    <RotateCcw size={16} />
                                  </Button>
                                )}
                                {canPurge && (
                                  <>
                                    {/* The rule divides the destructive action
                                    from the safe one; with no safe one to
                                    divide from it is a stray line. */}
                                    {canRestore && (
                                      <span
                                        aria-hidden="true"
                                        className="w-px h-5 shrink-0 bg-border mx-1"
                                      />
                                    )}
                                    <Button
                                      variant="ghostDanger"
                                      size="icon"
                                      onClick={() => askToPurge(item.id)}
                                      disabled={purgeMutation.isPending}
                                      aria-label={t("items:purgeItemNamed", {
                                        name: item.name,
                                      })}
                                      title={t("items:purgeItemNamed", {
                                        name: item.name,
                                      })}
                                    >
                                      <Trash2 size={16} />
                                    </Button>
                                  </>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              }
            />
          );
        }}
      </QueryResult>

      <Pagination {...pagination} />

      <ConfirmDialog
        open={restoreTarget !== null}
        title={t("items:confirmRestore")}
        message={
          restoreItem
            ? t("items:confirmRestoreDetails", {
                name: restoreItem.name,
                quantity: quantityText(restoreItem),
                location: placeText(restoreItem),
              })
            : ""
        }
        confirmLabel={t("items:restoreItem")}
        cancelLabel={t("common:actions.cancel")}
        variant="default"
        onConfirm={() => restoreTarget && handleRestore(restoreTarget)}
        onCancel={() => setRestoreTarget(null)}
      />

      {allowPermanentDelete && (
        <ConfirmDialog
          open={purgeTarget !== null}
          title={t("items:confirmPurge")}
          message={t("items:confirmPurgeMsg")}
          confirmLabel={t("items:purgeItem")}
          cancelLabel={t("common:actions.cancel")}
          variant="danger"
          onConfirm={() => purgeTarget && handlePurge(purgeTarget)}
          onCancel={() => {
            setPurgeTarget(null);
            setPurgeReason("");
          }}
        >
          <Textarea
            wrapperClassName="mt-3"
            label={t("items:purgeReasonLabel")}
            id="purge-reason"
            value={purgeReason}
            onChange={(e) => setPurgeReason(e.target.value)}
            placeholder={t("items:purgeReasonPlaceholder")}
            rows={2}
            className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-on placeholder:text-on-muted focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </ConfirmDialog>
      )}
    </div>
  );
}
