import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { QueryResult } from "@/components/ui/QueryResult";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useArchiveTabs } from "@/hooks/useArchiveTabs";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useMediaQuery } from "@/module-sdk";
import { useReturnTarget } from "@/module-sdk";
import { storagesApi } from "@/lib/api/storages";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import { queryKeys } from "@/hooks/queries/keys";
import { useUnarchiveStorage } from "@/modules/shared/hooks/useStorageMutations";
import { formatDate, locationPathBelowName } from "@/utils/helpers";
import type { ArchivedStorageLocation } from "@/types";

/**
 * Archived locations, and the way back: every other list, tree and picker hides them.
 * The row shows the path and the archive date because archived locations may share a
 * name and nothing else here tells them apart.
 */
export default function ArchivedStoragesPage() {
  const { t } = useTranslation(["locations", "common"]);
  const { setHeader } = useModulePageHeader();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // A module screen that archives its own places links here with its name: the places
  // it tagged would otherwise be hidden from this list while module data is hidden.
  const [searchParams] = useSearchParams();
  const fromModule = searchParams.get("module");
  // The linking screen names itself, so Back and Active lead to the list the restored
  // place appears on.
  const activeList = useReturnTarget() ?? "/inventory/locations";

  // The same tabs as on the active list, since neither state has a menu entry.
  const archiveTabs = useArchiveTabs("archived", (tab) => {
    if (tab === "active") navigate(activeList);
  });

  // The API requires `locations:write` to restore; without it the button would answer
  // 403.
  const canRestore = useCanWrite("locations");
  // At 360 px a table cannot hold a long name and the Restore button without a sideways
  // scroll, so the phone gets cards.
  const isPhone = useMediaQuery("(max-width: 767px)");

  useEffect(() => {
    setHeader({
      title: t("locations:archived.title"),
      subtitle: t("locations:archived.subtitle"),
      backTo: activeList,
    });
  }, [setHeader, t, activeList]);

  // The Active tab's module-data scope, so a restored row reappears there; coming from
  // a module screen, that module's places and the untagged ones instead. The scope is
  // part of the query key because each scope is a different answer.
  const excludeModuleContexts = !useShowModuleData() && !fromModule;
  const query = useQuery({
    queryKey: [
      ...queryKeys.storages.all,
      "archived",
      { excludeModuleContexts, fromModule },
    ],
    queryFn: async () => {
      const archived = await storagesApi.listArchived({
        excludeModuleContexts,
      });
      return fromModule
        ? archived.filter(
            (storage) =>
              !storage.context_tag || storage.context_tag === fromModule,
          )
        : archived;
    },
  });

  const restoreMutation = useUnarchiveStorage(
    t("locations:errors.cannotRestore"),
  );

  const handleRestore = (storage: ArchivedStorageLocation) => {
    restoreMutation.mutate(storage.id, {
      onSuccess: () => {
        toast.success(t("locations:messages.storageRestored"));
        queryClient.invalidateQueries({
          queryKey: [...queryKeys.storages.all, "archived"],
        });
      },
    });
  };

  return (
    <div className="space-y-4">
      <ReadOnlyNotice module="locations" />
      <ListControlBar primaryTabs={archiveTabs} />
      <QueryResult query={query}>
        {(storages) =>
          storages.length === 0 ? (
            <EmptyState
              icon={Archive}
              title={t("locations:archived.emptyTitle")}
              description={
                canRestore
                  ? t("locations:archived.emptyDescription")
                  : t("locations:archived.emptyDescriptionReadOnly")
              }
            />
          ) : isPhone ? (
            <ul data-testid="archived-storage-cards" className="space-y-3">
              {storages.map((storage) => (
                <li
                  key={storage.id}
                  data-testid="archived-storage-card"
                  className="bg-surface-card rounded-2xl border border-border shadow-sm p-4 space-y-3"
                >
                  <div>
                    <p className="font-medium text-on break-words">
                      {storage.name}
                    </p>
                    {locationPathBelowName(storage) && (
                      <p className="text-xs text-on-muted mt-0.5 break-words">
                        {locationPathBelowName(storage)}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-sm text-on-secondary tabular-nums">
                      {storage.archived_at ? (
                        formatDate(storage.archived_at)
                      ) : (
                        <span className="text-on-muted">—</span>
                      )}
                    </span>
                    {canRestore && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleRestore(storage)}
                        disabled={restoreMutation.isPending}
                        aria-label={t("locations:archived.restoreNamed", {
                          name: storage.name,
                        })}
                      >
                        <RotateCcw className="h-4 w-4 mr-2" />
                        {t("locations:archived.restore")}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wide text-on-secondary">
                        {t("locations:archived.name")}
                      </th>
                      <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wide text-on-secondary">
                        {t("locations:archived.archivedAt")}
                      </th>
                      {canRestore && (
                        <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wide text-on-secondary">
                          {t("locations:archived.actions")}
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {storages.map((storage) => (
                      <tr
                        key={storage.id}
                        data-testid="archived-storage-row"
                        className="border-b border-border last:border-0 hover:bg-surface"
                      >
                        <td className="px-4 py-3">
                          <span className="font-medium text-on">
                            {storage.name}
                          </span>
                          {locationPathBelowName(storage) && (
                            <p className="text-xs text-on-muted mt-0.5 truncate">
                              {locationPathBelowName(storage)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-on-secondary tabular-nums">
                          {storage.archived_at ? (
                            formatDate(storage.archived_at)
                          ) : (
                            <span className="text-on-muted">—</span>
                          )}
                        </td>
                        {canRestore && (
                          <td className="px-4 py-3 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleRestore(storage)}
                              disabled={restoreMutation.isPending}
                              aria-label={t("locations:archived.restoreNamed", {
                                name: storage.name,
                              })}
                            >
                              <RotateCcw className="h-4 w-4 mr-2" />
                              {t("locations:archived.restore")}
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )
        }
      </QueryResult>
    </div>
  );
}
