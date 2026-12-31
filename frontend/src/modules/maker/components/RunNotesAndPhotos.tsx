import { useTranslation } from "react-i18next";
import { Camera, Pencil } from "lucide-react";
import { RecordFrame } from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { useRunFiles } from "@/modules/maker/components/RunFiles";
import { useRunNote } from "@/modules/maker/components/RunNoteForm";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** A closed run's note and photos, as one card. */
export function RunNotesAndPhotos({
  order,
  canWrite,
  isPhone,
}: {
  order: ProductionOrder;
  canWrite: boolean;
  isPhone: boolean;
}) {
  const { t } = useTranslation("maker");
  const note = useRunNote(order, canWrite);
  const files = useRunFiles(order.id);
  // A phone's buttons are as wide as the card, under what they change.
  const size = isPhone ? "lg" : "sm";

  const buttons = (note.editable || files.canWrite) && (
    <div className={isPhone ? "grid gap-2" : "flex flex-wrap gap-2"}>
      {note.editable && !note.form && (
        <Button
          variant="outline"
          size={size}
          leftIcon={<Pencil size={16} aria-hidden="true" />}
          onClick={note.start}
          data-testid="maker-run-notes-edit"
        >
          {order.notes ? t("finished.change") : t("notes.add")}
        </Button>
      )}
      {files.canWrite && (
        <Button
          variant="outline"
          size={size}
          leftIcon={<Camera size={16} aria-hidden="true" />}
          onClick={files.pick}
          isLoading={files.uploading}
        >
          {t("finished.addPhoto")}
        </Button>
      )}
    </div>
  );

  const written =
    note.form ??
    (order.notes && (
      <p
        className="whitespace-pre-wrap text-sm text-on [overflow-wrap:anywhere]"
        data-testid="maker-run-notes"
      >
        {order.notes}
      </p>
    ));

  return (
    <>
      <RecordFrame
        title={t("finished.notesAndPhotos")}
        aside={isPhone ? undefined : buttons}
        data-testid="maker-run-attachments"
      >
        <div className="space-y-3 py-3">
          {written}
          {files.shown}
          {!written && !files.shown && (
            <p className="text-sm text-on-muted">{t("finished.noNotes")}</p>
          )}
          {isPhone && buttons}
        </div>
      </RecordFrame>
      {files.controls}
    </>
  );
}
