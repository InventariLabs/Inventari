import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import { useHasPermission } from "@/hooks/useHasPermission";
import { isKeyExpired } from "../expiry";
import { useRevokeApiKey } from "../hooks/useApiKeys";
import {
  useAssistantChoices,
  useAssistants,
  useCreateAssistant,
  useCreateAssistantKey,
  useSetAssistantRole,
  useUpdateAssistant,
} from "../hooks/useAssistants";
import type { ApiKey, ApiKeyCreated, Assistant, AssistantRole } from "../types";
import AssistantRow from "./AssistantRow";
import AssistantSheet from "./AssistantSheet";
import CopyKeyDialog from "./CopyKeyDialog";

/**
 * The organization's assistants, listed beside its people. Shown to whoever may both
 * add an account and manage keys, the two the server asks for.
 */
export default function AssistantsSection() {
  const isAdmin = useHasPermission("admin:access");
  const maySetKeys = useHasPermission("org:settings:write");
  return isAdmin && maySetKeys ? <Assistants /> : null;
}

/** The assistant being added or renamed. */
type Editing = { assistant?: Assistant } | null;

/** A key about to stop working, and whether another takes its place. */
type Ending = {
  kind: "replace" | "revoke";
  assistant: Assistant;
  key: ApiKey;
} | null;

function useAssistantActions() {
  const { t } = useTranslation("api_keys");
  const create = useCreateAssistant();
  const update = useUpdateAssistant();
  const setRole = useSetAssistantRole();
  const createKey = useCreateAssistantKey();
  const [editing, setEditing] = useState<Editing>(null);
  const [ending, setEnding] = useState<Ending>(null);
  // Held here only until its dialog is closed: the server never repeats it.
  const [issued, setIssued] = useState<ApiKeyCreated | null>(null);

  // Sent with `mutate`: the mutation itself reports a refusal, in the server's words.
  return {
    editing,
    setEditing,
    ending,
    setEnding,
    issued,
    setIssued,
    saving: create.isPending || update.isPending,
    busy: update.isPending || setRole.isPending || createKey.isPending,
    save: (name: string, role: AssistantRole) => {
      const assistant = editing?.assistant;
      if (assistant) {
        update.mutate(
          { id: assistant.id, name },
          { onSuccess: () => setEditing(null) },
        );
        return;
      }
      create.mutate(
        { name, ...role },
        {
          onSuccess: (added) => {
            setEditing(null);
            setIssued(added.key);
          },
        },
      );
    },
    changeRole: (assistant: Assistant, role: AssistantRole) =>
      setRole.mutate(
        { id: assistant.id, role },
        { onSuccess: () => toast.success(t("assistants.roleChanged")) },
      ),
    switchOnOrOff: (assistant: Assistant) =>
      update.mutate(
        { id: assistant.id, is_active: !assistant.is_active },
        {
          onSuccess: () =>
            toast.success(
              assistant.is_active
                ? t("assistants.switchedOffToast", { name: assistant.name })
                : t("assistants.switchedOnToast", { name: assistant.name }),
            ),
        },
      ),
    newKey: (assistant: Assistant) =>
      createKey.mutate({ id: assistant.id }, { onSuccess: setIssued }),
  };
}

/**
 * Confirms that a key stops working, with or without another in its place. A refusal is
 * shown in the dialog, which stays open.
 */
function EndKeyDialog({
  ending,
  onIssued,
  onClose,
}: {
  ending: Ending;
  onIssued: (key: ApiKeyCreated) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("api_keys");
  const createKey = useCreateAssistantKey();
  const revoke = useRevokeApiKey();
  const replacing = ending?.kind === "replace";

  return (
    <ConfirmDialog
      open={!!ending}
      title={
        replacing ? t("assistants.replaceTitle") : t("revokeConfirm.title")
      }
      message={
        replacing
          ? t("assistants.replaceMessage", { name: ending.assistant.name })
          : t("revokeConfirm.message", { name: ending?.key.name ?? "" })
      }
      confirmLabel={
        replacing ? t("assistants.replace") : t("revokeConfirm.confirm")
      }
      variant="danger"
      onConfirm={async () => {
        if (!ending) return;
        const { kind, assistant, key } = ending;
        if (kind === "revoke") {
          await revoke.mutateAsync(key.id);
          toast.success(t("revokedToast"));
        } else {
          const replacement = await createKey.mutateAsync({
            id: assistant.id,
            name: key.name,
            // The new key ends when the old one would have, unless that date is past:
            // such a key would never work.
            expires_at: isKeyExpired(key.expires_at) ? null : key.expires_at,
            replaces: key.id,
          });
          onIssued(replacement);
        }
        onClose();
      }}
      onCancel={onClose}
    />
  );
}

function Assistants() {
  const { t } = useTranslation("api_keys");
  const { data: assistants, isError, error, refetch } = useAssistants();
  const choices = useAssistantChoices();
  const actions = useAssistantActions();
  const { editing, ending, issued } = actions;

  return (
    <div className="px-4 py-3.5 space-y-2" data-testid="assistants-section">
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          <h3 className="text-xs font-medium text-on-muted">
            {t("assistants.title")}
          </h3>
          <p className="text-xs text-on-muted">{t("assistants.description")}</p>
          {/* A list that failed too is reported once, below. */}
          {choices.isError && !isError && (
            <InlineQueryError
              error={choices.error}
              message={t("assistants.choicesLoadFailed")}
              onRetry={() => void choices.refetch()}
            />
          )}
        </div>
        <Button
          variant="outline"
          size="sm"
          leftIcon={<Plus size={14} />}
          disabled={!choices.data}
          onClick={() => actions.setEditing({})}
        >
          {t("assistants.add")}
        </Button>
      </div>

      {isError ? (
        <QueryFailure
          error={error}
          message={t("assistants.loadFailed")}
          onRetry={() => {
            void refetch();
            if (choices.isError) void choices.refetch();
          }}
        />
      ) : !assistants ? (
        <div className="py-4 flex justify-center">
          <Loader2 size={18} className="animate-spin text-on-muted" />
        </div>
      ) : assistants.length === 0 ? (
        <p role="status" className="py-2.5 px-3 text-sm text-on-muted">
          {t("assistants.none")}
        </p>
      ) : (
        <ul className="space-y-1">
          {assistants.map((assistant) => (
            <AssistantRow
              key={assistant.id}
              assistant={assistant}
              choices={choices.data}
              busy={actions.busy}
              onRole={(role) => actions.changeRole(assistant, role)}
              onRename={() => actions.setEditing({ assistant })}
              onSwitch={() => actions.switchOnOrOff(assistant)}
              onNewKey={() => actions.newKey(assistant)}
              onReplaceKey={(key) =>
                actions.setEnding({ kind: "replace", assistant, key })
              }
              onRevokeKey={(key) =>
                actions.setEnding({ kind: "revoke", assistant, key })
              }
            />
          ))}
        </ul>
      )}

      {editing && (
        <AssistantSheet
          assistant={editing.assistant}
          choices={choices.data}
          isSaving={actions.saving}
          onSubmit={actions.save}
          onCancel={() => actions.setEditing(null)}
        />
      )}
      <EndKeyDialog
        ending={ending}
        onIssued={actions.setIssued}
        onClose={() => actions.setEnding(null)}
      />
      {issued && (
        <CopyKeyDialog
          apiKey={issued}
          onClose={() => actions.setIssued(null)}
        />
      )}
    </div>
  );
}
