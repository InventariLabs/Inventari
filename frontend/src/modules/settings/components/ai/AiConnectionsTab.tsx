import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import { TypedSlot } from "@/components/Slot";
import { useModules } from "@/contexts/ModulesContext";
import { AiConnectionList } from "@/modules/settings/components/ai/AiConnectionList";
import { AiConnectionFormModal } from "@/modules/settings/components/ai/AiConnectionFormModal";
import { PurposeBindingSelect } from "@/modules/settings/components/ai/PurposeBindingSelect";
import {
  useAiConnections,
  useAiPurposes,
  useDeleteAiConnection,
} from "@/modules/settings/hooks/useAiConnections";
import type { AiConnection } from "@/types/ai";

const EMPTY_DATA = {};

export default function AiConnectionsTab() {
  const { t } = useTranslation("modules");
  const { enabledModules } = useModules();

  const {
    data: connections = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useAiConnections();
  const {
    data: purposes = [],
    isError: purposesFailed,
    error: purposesError,
    refetch: refetchPurposes,
  } = useAiPurposes();
  const deleteConn = useDeleteAiConnection(t("config.deleteFailed"));

  const [editing, setEditing] = useState<AiConnection | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<AiConnection | null>(null);

  const boundIds = useMemo(() => {
    const set = new Set<string>();
    purposes.forEach((p) => {
      if (p.bound_connection_id) set.add(p.bound_connection_id);
    });
    return set;
  }, [purposes]);

  const onAdd = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const onEdit = (connection: AiConnection) => {
    setEditing(connection);
    setFormOpen(true);
  };

  const onDelete = (connection: AiConnection) => {
    if (boundIds.has(connection.id)) {
      toast.error(t("config.cannotDeleteBound"));
      return;
    }
    setConfirmDelete(connection);
  };

  const confirmAndDelete = () => {
    if (!confirmDelete) return;
    deleteConn.mutate(confirmDelete.id, {
      onSuccess: () => {
        setConfirmDelete(null);
        toast.success(t("config.deleteSuccess"));
      },
    });
  };

  // The empty state invites the reader to add a first connection; after a
  // failed read that would create a duplicate.
  if (isError) {
    return (
      <QueryFailure
        error={error}
        message={t("config.connectionsLoadFailed")}
        onRetry={() => refetch()}
      />
    );
  }

  if (isLoading) {
    return <p className="text-on-muted">{t("config.loading")}</p>;
  }

  return (
    <div className="space-y-4 md:space-y-6">
      {/* The button takes a line of its own where the two do not fit one. */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* No title: the shell header's h1 has these exact words. */}
        <p className="min-w-0 flex-1 basis-60 text-xs text-on-muted">
          {t("config.connectionsDescription")}
        </p>
        {/* The empty state has its own button with the same words. */}
        {connections.length > 0 && (
          <Button onClick={onAdd} leftIcon={<Plus size={16} />}>
            {t("config.addConnection")}
          </Button>
        )}
      </div>

      <AiConnectionList
        connections={connections}
        boundConnectionIds={boundIds}
        // Only a purpose whose module is on can run: one of a module that is
        // off must not make the list say AI works.
        serverDefaultServes={purposes.some(
          (p) =>
            p.bound_connection_id == null &&
            p.usable &&
            enabledModules.includes(p.owner_module),
        )}
        onAdd={onAdd}
        onEdit={onEdit}
        onDelete={onDelete}
      />

      {/* Without the purposes no binding shows, and the delete guard cannot
          tell a bound connection from a free one. The heading stays to say
          which section failed. */}
      {(purposesFailed || purposes.length > 0) && (
        <div className="flex flex-col gap-4">
          {/* h2: the page's second level, under the shell header's h1. */}
          <h2 className="text-sm font-semibold text-on uppercase tracking-wide">
            {t("config.bindingsTitle")}
          </h2>
          {purposesFailed ? (
            <InlineQueryError
              error={purposesError}
              message={t("config.purposesLoadFailed")}
              onRetry={() => void refetchPurposes()}
            />
          ) : (
            <div className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2">
              {purposes.map((purpose) => (
                <PurposeBindingSelect
                  key={purpose.key}
                  purpose={purpose}
                  connections={connections}
                  // With the owning module off, a binding changes nothing that
                  // runs, and the row says so.
                  available={enabledModules.includes(purpose.owner_module)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      <TypedSlot name="settings_ai_module_config" data={EMPTY_DATA} />

      <AiConnectionFormModal
        open={formOpen}
        editing={editing}
        connections={connections}
        onClose={() => setFormOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title={t("config.deleteConnection")}
        message={t("config.deleteConfirm", {
          name: confirmDelete?.name ?? "",
        })}
        confirmLabel={t("config.delete")}
        cancelLabel={t("config.cancel")}
        variant="danger"
        onConfirm={confirmAndDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
