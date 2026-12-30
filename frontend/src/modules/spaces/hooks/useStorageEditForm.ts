import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { useConfirm } from "@/hooks/useConfirm";
import { useFieldBuilderCommit } from "@/components/ui/FieldBuilder";
import {
  extractApiError,
  extractApiErrorCode,
  ReadableError,
} from "@/lib/errors";
import type {
  StorageLocation,
  FieldDefinition,
  StorageLocationSummary,
} from "@/types";
import {
  useUpdateStorage,
  useDeleteStorage,
} from "@/modules/shared/hooks/useStorageMutations";
import { useRecordForm } from "@/modules/shared/hooks/useRecordForm";
import { useMoveQuestion } from "@/modules/spaces/hooks/useMoveQuestion";
import { locationDeleteConsequences } from "@/modules/shared/lib/locationDelete";
import type { StorageReorgOperation } from "@/lib/api/storages";

export interface StorageEditFormData {
  name: string;
  description: string;
  /** Free text for where exactly the thing stands ("second shelf, by the door"). */
  location_details: string;
  parent_id: string | null;
  context_schema: string[];
  field_definitions: FieldDefinition[];
  short_code: string;
  label_show_description: boolean;
  /** Stock here fills pick faces; nothing replenishes it from another shelf. */
  is_reserve: boolean;
  location_type_id: string | null;
  /** The partner the location stands at; its goods are offered to nobody else. */
  partner_id: string | null;
}

function buildInitialFormData(storage: StorageLocation): StorageEditFormData {
  return {
    name: storage.name,
    description: storage.description || "",
    location_details: storage.location_details || "",
    parent_id: storage.parent_id || null,
    context_schema: storage.context_schema || [],
    field_definitions: storage.field_definitions || [],
    short_code: storage.short_code || "",
    label_show_description:
      (storage.settings?.label_show_description as boolean) ?? true,
    is_reserve: storage.settings?.is_reserve === true,
    location_type_id: storage.location_type_id || null,
    partner_id: storage.partner_id ?? null,
  };
}

export function useStorageEditForm(
  open: boolean,
  editingStorage: StorageLocation,
  /** The row the lists show for it: what the delete question counts. */
  row: StorageLocationSummary | undefined,
  onClose: () => void,
  onDeleteSuccess: () => void,
) {
  const { t } = useTranslation(["locations", "common"]);
  const { confirm, confirmDialogProps } = useConfirm();
  const moveQuestion = useMoveQuestion();

  const {
    fields: formData,
    setFields: setFormData,
    setField,
    markSaved,
  } = useRecordForm(
    {
      identity: open ? editingStorage.id : null,
      record: editingStorage,
      read: buildInitialFormData,
    },
    t("locations:settings.guardName"),
  );

  /** Shows a code the server has already stored, so it is not a change. */
  function takeStoredCode(code: string) {
    setField("short_code", code);
    markSaved({ short_code: code });
  }

  const fieldBuilder = useFieldBuilderCommit(formData.field_definitions);

  const updateMutation = useUpdateStorage();
  const deleteMutation = useDeleteStorage();

  function handleSave() {
    if (!formData.name.trim()) return;
    // A field typed into the builder but not confirmed joins the list, or the save
    // waits for the user to finish it.
    const fieldDefinitions = fieldBuilder.commit();
    if (!fieldDefinitions) return;
    if (formData.parent_id !== (editingStorage.parent_id ?? null)) {
      void askWhetherItMovedThenSave(fieldDefinitions);
      return;
    }
    save(undefined, fieldDefinitions).catch((err: unknown) => {
      toast.error(extractApiError(err, t("common:errors.actionFailed")));
    });
  }

  /**
   * A location with stock moved to another parent asks whether it physically moved;
   * backing out keeps the form as typed.
   */
  async function askWhetherItMovedThenSave(
    fieldDefinitions: FieldDefinition[],
  ) {
    try {
      await moveQuestion.ask(
        [{ op: "move", id: editingStorage.id, parent_id: formData.parent_id }],
        (operations) => save(operations[0]?.relocation, fieldDefinitions),
      );
    } catch (err: unknown) {
      toast.error(extractApiError(err, t("common:errors.actionFailed")));
    }
  }

  /** Rejects with the sentence to show, so the caller says where it goes. */
  async function save(
    relocation: StorageReorgOperation["relocation"],
    fieldDefinitions: FieldDefinition[],
  ) {
    const { short_code, label_show_description, is_reserve, ...rest } =
      formData;
    const payload = {
      ...rest,
      field_definitions: fieldDefinitions,
      ...(relocation ? { relocation } : {}),
      ...(short_code ? { short_code } : {}),
      settings: {
        ...(editingStorage.settings || {}),
        label_show_description,
        is_reserve,
      },
    };
    try {
      await updateMutation.mutateAsync({
        id: editingStorage.id,
        data: payload,
      });
    } catch (err: unknown) {
      // A name collision is a 409 with its own code; translate it instead of showing
      // the service's English sentence.
      const code = extractApiErrorCode(err);
      if (code === "STORAGE_CONFLICT") {
        throw new ReadableError(
          t("messages.nameTaken", { name: formData.name.trim() }),
        );
      }
      if (code === "STORAGE_SHORT_CODE_CONFLICT") {
        throw new ReadableError(t("messages.shortCodeTaken"));
      }
      throw new ReadableError(
        extractApiError(err, t("common:errors.actionFailed")),
      );
    }
    markSaved({ ...formData, field_definitions: fieldDefinitions });
    toast.success(t("messages.storageUpdated"));
    onClose();
  }

  async function handleDelete() {
    const message =
      t("locations:edit.deleteMessage", { name: editingStorage.name }) +
      locationDeleteConsequences(t, row);
    if (
      await confirm({
        title: t("common:actions.delete"),
        message,
        variant: "danger",
        confirmLabel: t("common:actions.delete"),
      })
    ) {
      deleteMutation.mutate(editingStorage.id, {
        onSuccess: () => {
          toast.success(t("messages.storageDeleted"));
          onDeleteSuccess();
        },
        onError: (err: unknown) => {
          toast.error(extractApiError(err, t("locations:errors.deleteFailed")));
        },
      });
    }
  }

  return {
    formData,
    setFormData,
    takeStoredCode,
    updateMutation,
    deleteMutation,
    confirmDialogProps,
    confirm,
    moveQuestion: moveQuestion.questionProps,
    fieldBuilderRef: fieldBuilder.ref,
    handleSave,
    handleDelete,
  };
}
