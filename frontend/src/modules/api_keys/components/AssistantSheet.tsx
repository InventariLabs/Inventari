import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { DiscardDraftDialog, useDiscardGuard } from "@/module-sdk";
import type { Assistant, AssistantChoices, AssistantRole } from "../types";
import AssistantRoleSelect from "./AssistantRoleSelect";

interface AssistantSheetProps {
  /** The assistant being renamed; absent, a new one is added. */
  assistant?: Assistant;
  choices?: AssistantChoices;
  isSaving: boolean;
  onSubmit: (name: string, role: AssistantRole) => void;
  onCancel: () => void;
}

/** Add an assistant (a name and what it may do), or give one another name. */
export default function AssistantSheet({
  assistant,
  choices,
  isSaving,
  onSubmit,
  onCancel,
}: AssistantSheetProps) {
  const { t } = useTranslation(["api_keys", "common"]);
  const [name, setName] = useState(assistant?.name ?? "");
  // The least an assistant can have, until somebody chooses more.
  const [role, setRole] = useState<AssistantRole>({ role: "viewer" });
  const title = assistant
    ? t("assistants.renameTitle")
    : t("assistants.addTitle");
  const discard = useDiscardGuard(
    name !== (assistant?.name ?? ""),
    onCancel,
    title,
  );

  return (
    <Sheet open onClose={discard.requestClose} aria-label={title}>
      <SheetHeader title={title} onClose={discard.requestClose} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSubmit(name.trim(), role);
        }}
      >
        <SheetBody className="space-y-4 p-5">
          <Input
            label={t("common:form.name")}
            placeholder={t("assistants.namePlaceholder")}
            value={name}
            maxLength={200}
            onChange={(e) => setName(e.target.value)}
            required
          />
          {!assistant && (
            <>
              <AssistantRoleSelect
                label={t("assistants.mayDo")}
                value={role}
                choices={choices}
                onChange={setRole}
              />
              <p className="text-xs text-on-muted">{t("assistants.never")}</p>
              <p className="text-xs text-on-muted">{t("assistants.keyNext")}</p>
            </>
          )}
        </SheetBody>
        <SheetFooter>
          <SheetActions>
            <Button
              type="button"
              variant="secondary"
              onClick={discard.requestClose}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" disabled={!name.trim()} isLoading={isSaving}>
              {assistant ? t("common:actions.save") : t("assistants.add")}
            </Button>
          </SheetActions>
        </SheetFooter>
      </form>
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}
