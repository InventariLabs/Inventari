import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import axios from "axios";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { DiscardDraftDialog, useDiscardGuard } from "@/module-sdk";
import { extractApiError } from "@/lib/errors";
import { AiConnectionFields } from "@/modules/settings/components/ai/AiConnectionFields";
import { providerDefaults } from "@/modules/settings/components/ai/providers";
import {
  useCreateAiConnection,
  useUpdateAiConnection,
} from "@/modules/settings/hooks/useAiConnections";
import type { AiConnection, AiConnectionDraft, LlmProvider } from "@/types/ai";

interface AiConnectionFormModalProps {
  open: boolean;
  editing: AiConnection | null;
  connections: AiConnection[];
  onClose: () => void;
}

const emptyCreate = (
  provider: LlmProvider = "openrouter",
): AiConnectionDraft => ({
  name: "",
  provider,
  api_key: null,
  temperature: null,
  max_tokens: null,
  top_p: null,
  // The provider the dialog opens on fills its own fields, as picking it from
  // the list does; otherwise accepting it and typing a key would be refused for
  // the empty address.
  ...providerDefaults(provider),
});

const editingToCreate = (connection: AiConnection): AiConnectionDraft => ({
  name: connection.name,
  provider: connection.provider,
  api_key: null,
  api_base_url: connection.api_base_url,
  model_name: connection.model_name,
  temperature: connection.temperature,
  max_tokens: connection.max_tokens,
  top_p: connection.top_p,
  capabilities: connection.capabilities ?? [],
});

// The fields this form can paint an inline error under. A 422 naming anything
// else keeps the toast, so no refusal is lost.
const INLINE_ERROR_FIELDS: ReadonlySet<string> = new Set([
  "name",
  "api_base_url",
]);

// The messages of a 422 that names only fields with an inline slot, or null.
const fieldErrorsFrom422 = (
  error: unknown,
): Partial<Record<keyof AiConnectionDraft, string>> | null => {
  if (!axios.isAxiosError(error)) return null;
  if (error.response?.status !== 422) return null;
  const detail: unknown = error.response.data?.detail;
  if (!Array.isArray(detail) || detail.length === 0) return null;

  const next: Record<string, string> = {};
  for (const entry of detail) {
    if (!entry || typeof entry !== "object") return null;
    const { loc, msg } = entry as { loc?: unknown; msg?: unknown };
    if (!Array.isArray(loc) || typeof msg !== "string") return null;
    const field = loc[loc.length - 1];
    if (typeof field !== "string" || !INLINE_ERROR_FIELDS.has(field)) {
      return null;
    }
    next[field] = msg;
  }
  return next;
};

export function AiConnectionFormModal({
  open,
  editing,
  connections,
  onClose,
}: AiConnectionFormModalProps) {
  const { t } = useTranslation("modules");
  const [draft, setDraft] = useState<AiConnectionDraft>(() => emptyCreate());
  const [errors, setErrors] = useState<
    Partial<Record<keyof AiConnectionDraft, string>>
  >({});

  const create = useCreateAiConnection(t("config.createFailed"));
  const update = useUpdateAiConnection(t("config.updateFailed"));

  // What the form opens with: the connection being edited, or an empty one.
  const opening = useMemo(
    () => (editing ? editingToCreate(editing) : emptyCreate()),
    [editing],
  );

  useEffect(() => {
    if (!open) return;
    setDraft(opening);
    setErrors({});
  }, [open, opening]);

  // Compared with what the form opened with, not with empty: an edit starts
  // filled in from the connection.
  const discard = useDiscardGuard(
    open && JSON.stringify(draft) !== JSON.stringify(opening),
    onClose,
    editing ? t("config.editConnection") : t("config.addConnection"),
  );

  const validate = (): boolean => {
    const next: Partial<Record<keyof AiConnectionDraft, string>> = {};
    const name = draft.name.trim();
    if (!name) {
      next.name = t("config.errorNameRequired");
    } else if (
      connections.some(
        (c) =>
          c.id !== editing?.id &&
          c.name.trim().toLowerCase() === name.toLowerCase(),
      )
    ) {
      next.name = t("config.errorNameTaken");
    }
    if (draft.capabilities.length === 0) {
      next.capabilities = t("config.errorCapabilityRequired");
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const onSubmit = () => {
    if (!validate()) return;
    // An onError here quiets the hook's toast for the whole mutation, so this
    // handler must report every failure: under the field a 422 names, else as a
    // toast.
    const onMutateError =
      (fallback: string) =>
      (error: unknown): void => {
        const inline = fieldErrorsFrom422(error);
        if (inline) {
          setErrors((prev) => ({ ...prev, ...inline }));
          return;
        }
        toast.error(extractApiError(error, fallback));
      };
    if (editing) {
      // The provider cannot change after creation: AiConnectionUpdate has
      // extra='forbid', so omit it (and api_key when unchanged).
      const { provider: _provider, ...rest } = draft;
      const updateData = {
        ...rest,
        api_key: draft.api_key ?? undefined,
      };
      update.mutate(
        { id: editing.id, data: updateData },
        {
          onSuccess: onClose,
          onError: onMutateError(t("config.updateFailed")),
        },
      );
    } else {
      create.mutate(draft, {
        onSuccess: onClose,
        onError: onMutateError(t("config.createFailed")),
      });
    }
  };

  const isPending = create.isPending || update.isPending;
  const title = editing
    ? t("config.editConnection")
    : t("config.addConnection");

  return (
    <Sheet
      open={open}
      onClose={discard.requestClose}
      maxWidth="lg"
      aria-label={title}
    >
      <SheetHeader title={title} onClose={discard.requestClose} />
      <SheetBody className="flex flex-col gap-4 p-5">
        <p className="m-0 text-sm text-on-muted">
          {t("config.formDescription")}
        </p>
        <AiConnectionFields
          value={draft}
          onChange={setDraft}
          errors={errors}
          hasSavedKey={Boolean(editing?.api_key)}
        />
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button
            variant="outline"
            onClick={discard.requestClose}
            disabled={isPending}
          >
            {t("config.cancel")}
          </Button>
          <Button onClick={onSubmit} disabled={isPending}>
            {isPending ? t("config.saving") : t("config.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}
