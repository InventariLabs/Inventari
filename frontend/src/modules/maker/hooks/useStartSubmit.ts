import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import {
  useCreateProductionOrder,
  useRecordMadeProduction,
  useStartNewProduction,
  useStartProduction,
  useUpdateProductionOrder,
} from "@/modules/maker/hooks/useProduction";
import {
  parseEmptyBomError,
  parseShortageError,
} from "@/modules/maker/lib/shortageError";
import type { StartForm } from "@/modules/maker/hooks/useStartForm";
import type {
  ProductionOrder,
  ProductionOrderCreateInput,
  ProductionOrderUpdate,
  ShortageEntry,
} from "@/modules/maker/types/maker";

export interface ShortageState {
  variant: "warning" | "danger";
  shortages: ShortageEntry[];
}

/** The fields a start and a finished run share. */
function closingFields(form: StartForm) {
  return {
    ingredient_lots: form.batches.payload,
    ...(form.used.payload.length > 0 && {
      used: form.used.payload,
      confirm_difference: form.used.confirmDifference,
    }),
  };
}

/** What a saved run takes over from the page before it is started. */
function changesOf(
  form: StartForm,
  payload: ProductionOrderCreateInput,
): ProductionOrderUpdate {
  return {
    ...(form.changed.resized &&
      (payload.from_ingredients
        ? { from_ingredients: payload.from_ingredients }
        : { planned_qty: payload.planned_qty })),
    ...(form.kind === "planned" && { production_date: form.day }),
    notes: payload.notes,
  };
}

/** Saving a run not yet saved: finished, planned or started now. */
function useSaveNew(
  form: StartForm,
  refuse: (err: unknown, confirmed: boolean) => void,
  done: (orderId: string, message: string) => void,
) {
  const { t } = useTranslation("maker");
  const create = useCreateProductionOrder();
  const record = useRecordMadeProduction();
  const start = useStartNewProduction();

  function save(
    payload: ProductionOrderCreateInput,
    confirmShortage: boolean,
  ): void {
    const then = (message: string) => ({
      onSuccess: (order: ProductionOrder) => done(order.id, message),
      onError: (err: unknown) => refuse(err, confirmShortage),
    });
    if (form.kind === "made") {
      record.mutate(
        {
          ...payload,
          ...(payload.from_ingredients && { actual_qty: form.cameOut }),
          best_before: form.bestBefore || null,
          ...closingFields(form),
        },
        then(t("create.successMade")),
      );
    } else if (form.kind === "planned") {
      create.mutate(
        { ...payload, confirm_shortage: confirmShortage },
        then(t("create.success")),
      );
    } else {
      start.mutate(
        { ...payload, ...closingFields(form) },
        then(t("progress.startSuccess")),
      );
    }
  }

  return {
    save,
    isSaving: create.isPending || record.isPending || start.isPending,
  };
}

/** Saving a planned run from its page: the plan alone, or its start. */
function useSaveDraft(
  form: StartForm,
  refuse: (err: unknown) => void,
  done: (orderId: string, message: string) => void,
) {
  const { t } = useTranslation("maker");
  const update = useUpdateProductionOrder();
  const start = useStartProduction();

  async function save(payload: ProductionOrderCreateInput): Promise<void> {
    const orderId = (form.order as ProductionOrder).id;
    try {
      if (form.changed.any || form.kind === "planned") {
        await update.mutateAsync({
          orderId,
          data: changesOf(form, payload),
        });
      }
      if (form.kind === "planned") {
        done(orderId, t("start.planSaved"));
        return;
      }
      await start.mutateAsync({
        orderId,
        data: {
          started_on: form.day,
          // A shortage does not stop a start: what the records hold is taken
          // and the rest is recorded as missing.
          allow_shortfall: true,
          ...closingFields(form),
        },
      });
      done(orderId, t("progress.startSuccess"));
    } catch (err) {
      refuse(err);
    }
  }

  return { save, isSaving: update.isPending || start.isPending };
}

/**
 * The start's one button. A plan goes through the shortage strategy (warn, then
 * "create anyway"; block); a start and a finished run take what the records
 * hold.
 */
export function useStartSubmit(form: StartForm) {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const [shortageState, setShortageState] = useState<ShortageState | null>(
    null,
  );

  function done(orderId: string, message: string) {
    setShortageState(null);
    toast.success(message);
    // The filled start page is not a page to come back to.
    navigate(`/maker/production/${orderId}`, { replace: true });
  }

  function refuse(err: unknown, confirmed: boolean) {
    const short = parseShortageError(err);
    if (short && (short.error !== "shortage_warning" || !confirmed)) {
      setShortageState({
        variant: short.error === "shortage_warning" ? "warning" : "danger",
        shortages: short.shortages,
      });
      return;
    }
    const emptyBom = parseEmptyBomError(err);
    if (emptyBom) {
      toast.error(t("detail.emptyBom"), {
        action: emptyBom.recipeId
          ? {
              label: t("detail.emptyBomAction"),
              onClick: () => navigate(`/maker/recipes/${emptyBom.recipeId}`),
            }
          : undefined,
      });
      return;
    }
    toast.error(extractApiError(err, t("create.errors.create")));
  }

  const fresh = useSaveNew(form, refuse, done);
  const draft = useSaveDraft(form, (err) => refuse(err, false), done);

  function submit(confirmShortage = false) {
    const payload = form.payload;
    if (!payload) {
      toast.error(t("create.errors.missingFields"));
      return;
    }
    if (form.order) void draft.save(payload);
    else fresh.save(payload, confirmShortage);
  }

  return {
    submit,
    isSaving: fresh.isSaving || draft.isSaving,
    shortageState,
    setShortageState,
  };
}
