import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Building2, Plus, Upload } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { QueryResult } from "@/components/ui/QueryResult";
import Pagination from "@/components/ui/Pagination";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import {
  PHONE_QUERY,
  PageActions,
  PhoneListTop,
  useFilteredList,
  useMediaQuery,
} from "@/module-sdk";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { usePartners, usePartner } from "@/modules/partners/hooks/usePartners";
import { usePartnerToggleActive } from "@/modules/partners/hooks/usePartnerToggleActive";
import type { Partner } from "@/types";
import PartnerFormModal from "@/modules/partners/components/PartnerFormModal";
import { PartnerList } from "@/modules/partners/components/PartnerList";
import PartnerImportModal from "@/modules/partners/components/PartnerImportModal";
import { PartnerDetailSheet } from "@/modules/partners/components/PartnerDetailSheet";

type Filter = "all" | "active" | "inactive";
const FILTERS: Filter[] = ["active", "inactive", "all"];

const PAGE_LIMIT = 25;

/**
 * Tells an account without partners from a tab or search that matches none, by counting
 * every partner. The API lists active ones unless told otherwise, so active and
 * inactive are counted separately.
 */
function EmptyPartnerList({
  canWrite,
  onCreate,
}: {
  canWrite: boolean;
  onCreate: () => void;
}) {
  const { t } = useTranslation("partners");
  const activeCount = usePartners({ is_active: true, limit: 1 });
  const inactiveCount = usePartners({ is_active: false, limit: 1 });
  return (
    <QueryResult query={activeCount}>
      {(active) => (
        <QueryResult query={inactiveCount}>
          {(inactive) =>
            active.total + inactive.total === 0 ? (
              <EmptyState
                icon={Building2}
                title={t("noPartners")}
                description={t("noPartnersDesc")}
                primaryAction={
                  canWrite ? (
                    <EmptyStateAction
                      variant="outline"
                      leftIcon={Plus}
                      label={t("newPartner")}
                      onClick={onCreate}
                    />
                  ) : undefined
                }
              />
            ) : (
              <EmptyState
                icon={Building2}
                title={t("noMatches")}
                description={t("noMatchesDesc")}
              />
            )
          }
        </QueryResult>
      )}
    </QueryResult>
  );
}

export default function PartnersPage() {
  const { t } = useTranslation("partners");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("partners");
  const list = useFilteredList(
    { status: { default: "active" } },
    { searchDebounceMs: 400, limit: PAGE_LIMIT },
  );
  const isPhone = useMediaQuery(PHONE_QUERY);
  const filter = FILTERS.find((f) => f === list.values.status) ?? "active";
  const [editingPartner, setEditingPartner] = useState<Partner | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [viewingPartner, setViewingPartner] = useState<Partner | null>(null);

  // A link from another screen (a receipt refused for a missing tax ID) opens the
  // partner's form, once.
  const [params] = useSearchParams();
  const editId = canWrite ? params.get("edit") : null;
  const { data: linkedPartner } = usePartner(editId);
  const openedFromLink = useRef<string | null>(null);
  useEffect(() => {
    if (!editId || !linkedPartner || openedFromLink.current === editId) return;
    openedFromLink.current = editId;
    setEditingPartner(linkedPartner);
  }, [editId, linkedPartner]);

  const isActive = filter === "all" ? undefined : filter === "active";

  const partnersQuery = usePartners({
    search: list.search || undefined,
    is_active: isActive,
    limit: list.limit,
    offset: list.skip,
  });
  // A failed read shows no list, so nothing counts, orders or pages one.
  const data = partnersQuery.isError ? undefined : partnersQuery.data;

  const { toggleActive: handleToggleActive, confirmDialogProps } =
    usePartnerToggleActive();

  useEffect(() => {
    setHeader({
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "import",
              label: t("import.button"),
              icon: <Upload size={16} aria-hidden="true" />,
              variant: "outline",
              onSelect: () => setShowImportModal(true),
            },
            {
              id: "new",
              label: isPhone ? t("newShort") : t("newPartner"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              onSelect: () => setShowCreateModal(true),
            },
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, canWrite, isPhone]);

  const count = data?.total ?? 0;
  // The arrows above the list and the line under it turn the same pages.
  const paging = {
    skip: list.skip,
    limit: list.limit,
    total: count,
    onPrev: list.onPrev,
    onNext: list.onNext,
  };
  const countLabels: Record<Filter, string> = {
    active: t("count.active", { count }),
    inactive: t("count.inactive", { count }),
    all: t("count.all", { count }),
  };
  const statusTabs = {
    value: filter,
    onChange: (v: string) => list.setFilter("status", v),
    options: FILTERS.map((f) => ({
      value: f,
      label: t(`filter${f.charAt(0).toUpperCase() + f.slice(1)}`),
    })),
  };

  return (
    <div className="space-y-2 md:space-y-6">
      <ReadOnlyNotice module="partners" />
      {isPhone ? (
        <PhoneListTop
          search={{
            value: list.searchInput,
            onChange: list.setSearchInput,
            placeholder: t("searchPlaceholderShort"),
          }}
          summary={data && countLabels[filter]}
          sortLabel={t("columns.name")}
          sheet={{
            activeCount: filter === "active" ? 0 : 1,
            onClear: () => list.setFilter("status", "active"),
            children: <ListControlBar primaryTabs={statusTabs} />,
          }}
        />
      ) : (
        <ListControlBar
          search={{
            value: list.searchInput,
            onChange: list.setSearchInput,
            placeholder: t("searchPlaceholder"),
          }}
          resultCount={data?.total}
          paging={paging}
          primaryTabs={statusTabs}
        />
      )}

      {/* Partner list */}
      <QueryResult query={partnersQuery} errorMessage={t("loadFailed")}>
        {(data) => {
          const list = data?.items ?? [];
          if (list.length === 0) {
            return (
              <EmptyPartnerList
                canWrite={canWrite}
                onCreate={() => setShowCreateModal(true)}
              />
            );
          }
          return (
            <PartnerList
              partners={list}
              canWrite={canWrite}
              onOpen={setViewingPartner}
              onEdit={setEditingPartner}
              onToggleActive={handleToggleActive}
            />
          );
        }}
      </QueryResult>

      {data && data.items.length > 0 && data.total > list.limit && (
        <Pagination {...paging} />
      )}

      {/* Modals */}
      {showCreateModal && (
        <PartnerFormModal onClose={() => setShowCreateModal(false)} />
      )}
      {showImportModal && (
        <PartnerImportModal onClose={() => setShowImportModal(false)} />
      )}
      {editingPartner && (
        <PartnerFormModal
          partner={editingPartner}
          onClose={() => setEditingPartner(null)}
        />
      )}
      {viewingPartner && !editingPartner && (
        <PartnerDetailSheet
          canWrite={canWrite}
          partner={viewingPartner}
          onClose={() => setViewingPartner(null)}
          onEdit={(partner) => {
            // The sheet stays open underneath and shows the refreshed data once the
            // form closes.
            setEditingPartner(partner);
          }}
          onToggleActive={(partner) => {
            setViewingPartner(null);
            handleToggleActive(partner);
          }}
        />
      )}
      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
