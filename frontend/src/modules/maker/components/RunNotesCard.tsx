import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Textarea } from "@/components/ui/Textarea";
import { useUpdateProductionOrder } from "@/modules/maker/hooks/useProduction";
import type { ProductionOrder } from "@/modules/maker/types/maker";

interface RunNotesCardProps {
  order: ProductionOrder;
  canWrite: boolean;
}

/**
 * A run's notes. A draft's are edited with the rest of its plan; once the run
 * has started they stay writable here — while it runs and after it closed,
 * which is when there is something to note. A change moves no stock and goes
 * into the activity log.
 */
export function RunNotesCard({ order, canWrite }: RunNotesCardProps) {
  const { t } = useTranslation("maker");
  const update = useUpdateProductionOrder(t("detail.saveFailed"));
  const [draft, setDraft] = useState<string | null>(null);
  const editable = canWrite && order.status !== "DRAFT";
  if (!order.notes && !editable) return null;

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (draft === null) return;
    update.mutate(
      { orderId: order.id, data: { notes: draft.trim() } },
      { onSuccess: () => setDraft(null) },
    );
  }

  return (
    <Card className="p-4 space-y-2" data-testid="maker-run-notes">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs uppercase tracking-widest text-on-muted font-medium">
          {t("detail.card.notes")}
        </h3>
        {editable && draft === null && (
          <Button
            size="sm"
            variant="ghost"
            leftIcon={<Pencil size={16} />}
            onClick={() => setDraft(order.notes ?? "")}
            data-testid="maker-run-notes-edit"
          >
            {order.notes ? t("notes.edit") : t("notes.add")}
          </Button>
        )}
      </div>
      {draft === null ? (
        order.notes && (
          <p className="text-sm text-on whitespace-pre-wrap">{order.notes}</p>
        )
      ) : (
        <form onSubmit={save} className="space-y-2" data-holds-input>
          <Textarea
            label={t("detail.notes")}
            value={draft}
            maxLength={500}
            rows={3}
            onChange={(e) => setDraft(e.target.value)}
            data-testid="maker-run-notes-input"
          />
          <p className="text-xs text-on-muted">{t("notes.hint")}</p>
          <div className="flex gap-2">
            <Button
              type="submit"
              disabled={update.isPending}
              data-testid="maker-run-notes-save"
            >
              {t("detail.save")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDraft(null)}
            >
              {t("detail.cancelEdit")}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
