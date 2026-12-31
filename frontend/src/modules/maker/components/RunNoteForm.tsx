import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Textarea";
import { useUpdateProductionOrder } from "@/modules/maker/hooks/useProduction";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * A run's note being written. A draft's is edited with the rest of its plan;
 * once started it stays writable, after the run closed too. A change moves no
 * stock and goes into the activity log.
 */
export function useRunNote(order: ProductionOrder, canWrite: boolean) {
  const { t } = useTranslation("maker");
  const update = useUpdateProductionOrder(t("detail.saveFailed"));
  const [draft, setDraft] = useState<string | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (draft === null) return;
    update.mutate(
      { orderId: order.id, data: { notes: draft.trim() } },
      { onSuccess: () => setDraft(null) },
    );
  }

  return {
    editable: canWrite && order.status !== "DRAFT",
    start: () => setDraft(order.notes ?? ""),
    /** The open form, or null while the note is only read. */
    form:
      draft === null ? null : (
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
      ),
  };
}
