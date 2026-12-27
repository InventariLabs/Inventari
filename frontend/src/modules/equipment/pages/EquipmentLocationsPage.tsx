import { Link } from "react-router-dom";
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { locationPathBelowName } from "@/utils/helpers";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, MapPin, Archive } from "lucide-react";
import { toast } from "sonner";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  LocationCombobox,
  useDebounce,
  useLocationPages,
  PHONE_QUERY,
  PageActions,
  PhoneList,
  PhoneListTop,
  useMediaQuery,
} from "@/module-sdk";
import { Card, CardContent } from "@/components/ui/Card";
import { useConfirm } from "@/hooks/useConfirm";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState";
import { QueryError } from "@/components/ui/QueryResult";
import LoadingSpinner from "@/components/LoadingSpinner";
import {
  ListControlBar,
  type ListControlBarSearchProps,
} from "@/components/ui/ListControlBar";
import {
  useCreateStorageHierarchy,
  useUpdateStorage,
  useDeleteStorage,
  useArchiveStorage,
} from "@/modules/shared/hooks/useStorageMutations";
import { locationDeleteConsequences } from "@/modules/shared/lib/locationDelete";
import { LocationPhoneRow } from "@/modules/equipment/components/LocationPhoneRow";
import {
  equipmentHere,
  equipmentSubtree,
  recordsBlockingDelete,
} from "@/modules/equipment/lib/locationCounts";
import { queryKeys } from "@/hooks/queries/keys";
import type { StorageLocationSummary } from "@/types";

interface LocationFormProps {
  initial?: { name: string; description: string; parentId?: string | null };
  onSave: (name: string, description: string, parentId: string) => void;
  onCancel: () => void;
  isSaving: boolean;
}

function LocationForm({
  initial,
  onSave,
  onCancel,
  isSaving,
}: LocationFormProps) {
  const { t } = useTranslation(["equipment", "common"]);
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [parentId, setParentId] = useState(initial?.parentId ?? "");

  return (
    <Card className="p-4 border-primary-200 dark:border-primary-800">
      <div className="space-y-3">
        <div>
          <Input
            label={t("locations.name")}
            required
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("locations.namePlaceholder")}
          />
        </div>
        <div>
          <Input
            label={t("locations.description")}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("locations.descriptionPlaceholder")}
          />
        </div>
        <LocationCombobox
          // Under a shared warehouse place too, not only the module's own.
          scope={{ moduleScope: "equipment", includeUniversal: true }}
          creatable={false}
          value={parentId}
          onChange={setParentId}
          id="equipment-location-parent"
          label={t("locations.parent")}
          placeholder={t("locations.parentNone")}
          searchPlaceholder={t("common:search")}
          emptyMessage={t("common:noResults")}
          clearable
          clearLabel={t("locations.parentNone")}
        />
        <div className="flex gap-2 justify-end pt-1">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            {t("common:form.cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={isSaving || !name.trim()}
            onClick={() => onSave(name.trim(), description.trim(), parentId)}
          >
            {t("locations.save")}
          </Button>
        </div>
      </div>
    </Card>
  );
}

/**
 * Archive beside Delete only where the place holds nothing itself: the server
 * refuses to delete a place an asset was ever checked out to and names
 * archiving. A place with records keeps the disabled Delete and its reason.
 */
function LocationActions({
  name,
  blocking,
  assetsOnly,
  deleting,
  archiving,
  onEdit,
  onArchive,
  onDelete,
}: {
  name: string;
  blocking: number;
  /** Every record blocking the delete is an asset of this module. */
  assetsOnly: boolean;
  deleting: boolean;
  archiving: boolean;
  onEdit: () => void;
  onArchive: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation(["equipment", "common"]);
  const refusal = assetsOnly
    ? t("locations.cannotDeleteAssets", { count: blocking })
    : t("locations.cannotDeleteHolding", { count: blocking });
  return (
    <div className="flex items-center gap-1">
      {/* First, so Edit and Delete keep their place on rows without it. */}
      {blocking === 0 && (
        <Button
          variant="ghost"
          size="icon"
          onClick={onArchive}
          disabled={archiving}
          aria-label={t("common:a11y.archiveNamed", { name })}
        >
          <Archive size={16} />
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        onClick={onEdit}
        aria-label={t("common:a11y.editNamed", { name })}
      >
        <Pencil size={16} />
      </Button>
      {/* A refused Delete still takes the tap: there is no hover for the
      reason on touch. */}
      <Button
        variant="ghostDanger"
        size="icon"
        onClick={blocking > 0 ? () => toast.info(refusal) : onDelete}
        disabled={deleting}
        aria-disabled={blocking > 0 || undefined}
        className={blocking > 0 ? "opacity-50" : undefined}
        title={blocking > 0 ? refusal : undefined}
        aria-label={
          blocking > 0 ? refusal : t("common:a11y.deleteNamed", { name })
        }
      >
        <Trash2 size={16} />
      </Button>
    </div>
  );
}

/**
 * The way to archived places. The link carries the module (inventory hides
 * module data otherwise) and this screen for Back and Active.
 */
function ArchivedLocationsLink() {
  const { t } = useTranslation(["equipment", "locations"]);
  return (
    <div className="flex justify-center">
      <Link
        to="/equipment/locations/archived?module=equipment"
        state={{ backTo: "/equipment/locations" }}
        className="inline-flex min-h-6 items-center text-sm text-on-primary hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
      >
        {t("locations:archived.title")}
      </Link>
    </div>
  );
}

/** The search above the locations: the phone's list top or the desktop bar. */
function LocationListControls({
  search,
  isPhone,
  unanswered,
  needle,
  found,
}: {
  search: ListControlBarSearchProps;
  isPhone: boolean;
  /** The list is loading or failed, so there is nothing to count. */
  unanswered: boolean;
  needle: string;
  found: number;
}) {
  const { t } = useTranslation(["equipment", "locations", "common"]);
  if (!isPhone) {
    return (
      <ListControlBar
        search={search}
        resultCount={needle && !unanswered ? found : undefined}
      />
    );
  }
  return (
    <PhoneListTop
      search={search}
      summary={
        unanswered ? undefined : t("locationsPage.count", { count: found })
      }
      sortLabel={t("list.sort.name")}
    />
  );
}

export default function EquipmentLocationsPage() {
  const { t } = useTranslation(["equipment", "locations", "common"]);
  const { setHeader } = useModulePageHeader();
  // Locations are core: the API checks `locations:write`.
  const canWrite = useCanWrite("locations");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const queryClient = useQueryClient();

  // Scope is what the API resolves (tagged for equipment or holding its records),
  // not a context_tag filter, as most assets stand in untagged places. Delete is
  // then not offered on unrelated ones.
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  // Paged, searched server-side by name, path and short code; the path tells
  // same-named shelves apart.
  const needle = useDebounce(search.trim(), 300);
  const {
    data: pages,
    isLoading,
    isError,
    error,
    refetch,
    isPlaceholderData,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useLocationPages(
    { moduleScope: "equipment" },
    { search: needle, counts: true },
  );
  const locations = pages?.pages.flatMap((page) => page.items) ?? [];
  const found = pages?.pages[0]?.total ?? 0;
  // An empty answer to the last search is not the answer to this one.
  const awaiting = isLoading || (isPlaceholderData && locations.length === 0);

  useEffect(() => {
    if (showAddForm) return;
    setHeader({
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "new",
              label: isPhone
                ? t("common:actions.add")
                : t("locations.addTitle"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              onSelect: () => setShowAddForm(true),
            },
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, showAddForm, canWrite, isPhone]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.storages.all });

  const createMutation = useCreateStorageHierarchy(t("locations.createFailed"));

  const updateMutation = useUpdateStorage(t("locations.updateFailed"));

  const deleteMutation = useDeleteStorage(t("locations.deleteFailed"));

  const archiveMutation = useArchiveStorage(
    t("locations:errors.cannotArchive"),
  );

  const { confirm, confirmDialogProps } = useConfirm();

  // Deleting moves child places up, so the confirmation says so, counted by the
  // server from the whole tree, in the core `locations:edit` sentence shared with
  // the spaces sheet. Places holding records never get here
  // (`recordsBlockingDelete`).
  const handleDelete = async (loc: StorageLocationSummary) => {
    const message =
      t("locations.confirmDelete", { name: loc.name }) +
      locationDeleteConsequences(t, loc);
    const ok = await confirm({
      title: t("locations.deleteTitle", "Delete location"),
      message,
      variant: "danger",
      confirmLabel: t("common:actions.delete"),
    });
    if (!ok) return;
    deleteMutation.mutate(loc.id, {
      onSuccess: () => {
        toast.success(t("locations.deleted"));
        invalidate();
      },
    });
  };

  // The server refuses to delete a place an asset was ever checked out to and
  // names archiving; the row's count cannot show that history. Offered only for a
  // place holding nothing: archiving one with records would ask where they go.
  const handleArchive = async (loc: StorageLocationSummary) => {
    const ok = await confirm({
      title: t("locations:edit.archiveTitle", { name: loc.name }),
      // Nothing stands here to ask about; the places inside stay.
      message: [
        t("locations.archiveConfirm"),
        t("locations:edit.archiveReversible"),
        loc.direct_children_count
          ? t("locations:edit.archiveSubLocations", {
              count: loc.direct_children_count,
            })
          : null,
      ]
        .filter(Boolean)
        .join(" "),
      variant: "danger",
      confirmLabel: t("locations:edit.archive"),
    });
    if (!ok) return;
    archiveMutation.mutate(loc.id, {
      onSuccess: () => {
        toast.success(t("locations:messages.storageArchived"));
        invalidate();
      },
    });
  };

  const searchField = {
    value: search,
    onChange: setSearch,
    placeholder: t("locationsPage.search"),
  };

  const editForm = (loc: StorageLocationSummary) => (
    <LocationForm
      key={loc.id}
      initial={{
        name: loc.name,
        description: loc.description ?? "",
        parentId: loc.parent_id,
      }}
      onSave={(name, description, parentId) =>
        updateMutation.mutate(
          {
            id: loc.id,
            data: {
              name,
              description: description || null,
              parent_id: parentId || null,
            },
          },
          {
            onSuccess: () => {
              toast.success(t("locations.updated"));
              setEditingId(null);
              invalidate();
            },
          },
        )
      }
      onCancel={() => setEditingId(null)}
      isSaving={updateMutation.isPending}
    />
  );

  return (
    <div className="space-y-2 md:space-y-6">
      <ReadOnlyNotice module="locations" permission="locations:write" />
      {showAddForm && canWrite && (
        <div className="mb-4">
          <LocationForm
            onSave={(name, description, parentId) =>
              createMutation.mutate(
                {
                  parent_id: parentId || undefined,
                  steps: [{ name }],
                  description: description || undefined,
                  context_tag: "equipment",
                  context_schema: [],
                },
                {
                  onSuccess: () => {
                    toast.success(t("locations.created"));
                    setShowAddForm(false);
                    invalidate();
                  },
                },
              )
            }
            onCancel={() => setShowAddForm(false)}
            isSaving={createMutation.isPending}
          />
        </div>
      )}

      {(locations.length > 0 || needle) && (
        <LocationListControls
          search={searchField}
          isPhone={isPhone}
          unanswered={isError || awaiting}
          needle={needle}
          found={found}
        />
      )}

      {isError ? (
        <QueryError error={error} onRetry={() => refetch()} />
      ) : awaiting ? (
        <LoadingSpinner />
      ) : !needle && locations.length === 0 && !showAddForm ? (
        <EmptyState
          icon={MapPin}
          title={t("locationsPage.empty")}
          description={t("locationsPage.emptyDescription")}
          primaryAction={
            canWrite ? (
              <EmptyStateAction
                // Outline: the header's add is the one filled action.
                variant="outline"
                label={t("locations.addTitle")}
                onClick={() => setShowAddForm(true)}
                leftIcon={Plus}
              />
            ) : undefined
          }
        />
      ) : locations.length === 0 ? (
        <p className="text-sm text-on-muted text-center py-8">
          {t("locationsPage.noResults")}
        </p>
      ) : (
        <div className="space-y-2">
          {isPhone && (
            <PhoneList>
              {locations.map((loc) =>
                editingId === loc.id ? (
                  <li key={loc.id} className="p-3">
                    {editForm(loc)}
                  </li>
                ) : (
                  <LocationPhoneRow
                    key={loc.id}
                    location={loc}
                    canWrite={canWrite}
                    isDeletePending={deleteMutation.isPending}
                    isArchivePending={archiveMutation.isPending}
                    onEdit={() => setEditingId(loc.id)}
                    onArchive={() => void handleArchive(loc)}
                    onDelete={() => void handleDelete(loc)}
                  />
                ),
              )}
            </PhoneList>
          )}
          {!isPhone &&
            locations.map((loc) =>
              editingId === loc.id ? (
                editForm(loc)
              ) : (
                <Card key={loc.id} data-testid="location-row" className="p-4">
                  <CardContent className="p-0">
                    <div className="flex items-center gap-4">
                      <div className="flex-shrink-0 w-9 h-9 rounded-lg bg-primary-50 dark:bg-primary-900/30 flex items-center justify-center">
                        <MapPin size={18} className="text-primary-500" />
                      </div>
                      {/* Flex, so name and code do not glue together. */}
                      <div className="flex-1 min-w-0 flex flex-col">
                        {/* The link is gated on the HERE count, which the asset list answers
                        for, so it never promises more than it delivers. */}
                        {equipmentHere(loc) > 0 ? (
                          <Link
                            to={`/equipment/assets?location=${loc.id}`}
                            className="flex items-center min-h-8 font-medium text-sm text-on hover:text-primary-600 hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
                            title={t("locations.view_assets")}
                            aria-label={`${loc.name} — ${t("locations.view_assets")}`}
                          >
                            {loc.name}
                          </Link>
                        ) : (
                          <span className="flex items-center min-h-8 font-medium text-sm text-on">
                            {loc.name}
                          </span>
                        )}
                        <span className="flex flex-wrap items-center gap-x-2">
                          {loc.context_tag === "equipment" && (
                            <span className="inline-flex items-center px-1.5 py-px rounded-md bg-accent-50 text-accent-700 border border-accent-200 dark:bg-accent-900/40 dark:text-accent-200 dark:border-accent-800 text-[10px] font-medium uppercase tracking-wide">
                              {t("locationsPage.equipmentTag", "Equipment")}
                            </span>
                          )}
                          {/* Both numbers when "here" and "in the subtree" differ. */}
                          {equipmentSubtree(loc) > 0 &&
                            (equipmentHere(loc) === equipmentSubtree(loc) ? (
                              <span className="text-[10px] text-on-muted">
                                {t("locations.holding", {
                                  count: equipmentSubtree(loc),
                                })}
                              </span>
                            ) : (
                              <span className="text-[10px] text-on-muted">
                                {t("locations.holdingHereAndBelow", {
                                  here: equipmentHere(loc),
                                  below: equipmentSubtree(loc),
                                })}
                              </span>
                            ))}
                          {recordsBlockingDelete(loc) > equipmentHere(loc) && (
                            <span className="text-[10px] text-on-muted">
                              {t("locations.holdingTotal", {
                                count: recordsBlockingDelete(loc),
                              })}
                            </span>
                          )}
                        </span>
                      </div>
                      {canWrite && (
                        <LocationActions
                          name={loc.name}
                          blocking={recordsBlockingDelete(loc)}
                          assetsOnly={
                            recordsBlockingDelete(loc) === equipmentHere(loc)
                          }
                          deleting={deleteMutation.isPending}
                          archiving={archiveMutation.isPending}
                          onEdit={() => setEditingId(loc.id)}
                          onArchive={() => handleArchive(loc)}
                          onDelete={() => handleDelete(loc)}
                        />
                      )}
                    </div>
                    <div className="flex flex-col pl-[3.25rem]">
                      {loc.description && (
                        <p className="row-name text-xs text-on mt-0.5">
                          {loc.description}
                        </p>
                      )}
                      {locationPathBelowName(loc) && (
                        <p className="row-name text-xs text-on-muted mt-0.5">
                          {locationPathBelowName(loc)}
                        </p>
                      )}
                      {loc.short_code && (
                        <span className="text-xs font-mono text-on-muted">
                          {loc.short_code}
                        </span>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ),
            )}
          {hasNextPage && (
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                onClick={() => void fetchNextPage()}
                disabled={isFetchingNextPage}
              >
                {t("locationsPage.showMore")}
              </Button>
            </div>
          )}
        </div>
      )}
      <ArchivedLocationsLink />
      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
