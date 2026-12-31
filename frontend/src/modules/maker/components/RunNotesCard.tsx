import { useTranslation } from "react-i18next";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useRunNote } from "@/modules/maker/components/RunNoteForm";
import type { ProductionOrder } from "@/modules/maker/types/maker";

interface RunNotesCardProps {
  order: ProductionOrder;
  canWrite: boolean;
}

/** The note of an open run. */
export function RunNotesCard({ order, canWrite }: RunNotesCardProps) {
  const { t } = useTranslation("maker");
  const note = useRunNote(order, canWrite);
  if (!order.notes && !note.editable) return null;

  return (
    <Card className="p-4 space-y-2" data-testid="maker-run-notes">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs uppercase tracking-widest text-on-muted font-medium">
          {t("detail.card.notes")}
        </h3>
        {note.editable && !note.form && (
          <Button
            size="sm"
            variant="ghost"
            leftIcon={<Pencil size={16} />}
            onClick={note.start}
            data-testid="maker-run-notes-edit"
          >
            {order.notes ? t("notes.edit") : t("notes.add")}
          </Button>
        )}
      </div>
      {note.form ??
        (order.notes && (
          <p className="text-sm text-on whitespace-pre-wrap">{order.notes}</p>
        ))}
    </Card>
  );
}
