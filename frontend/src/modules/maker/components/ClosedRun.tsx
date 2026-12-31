import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Star } from "lucide-react";
import {
  useIsHomeProfile,
  useModulePageHeader,
  useRecordOnPhone,
} from "@/module-sdk";
import { Card } from "@/components/ui/Card";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { BarcodeLabelSheet } from "@/modules/shared/components/BarcodeLabelSheet";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import { useBatchHold } from "@/modules/maker/components/BatchHold";
import { ClosedRunActions } from "@/modules/maker/components/ClosedRunActions";
import {
  GoodBatchActions,
  type GoodBatchHandle,
} from "@/modules/maker/components/GoodBatchActions";
import { OrderStockMoves } from "@/modules/maker/components/OrderStockMoves";
import { ProductionStatusBadge } from "@/modules/maker/components/ProductionStatusBadge";
import { ReverseRunAction } from "@/modules/maker/components/ReverseRunAction";
import { RunIngredientsCard } from "@/modules/maker/components/RunIngredientsCard";
import { RunLabelCard } from "@/modules/maker/components/RunLabelCard";
import { RunNotesAndPhotos } from "@/modules/maker/components/RunNotesAndPhotos";
import { RunResult } from "@/modules/maker/components/RunResult";
import { RunTimeline } from "@/modules/maker/components/RunTimeline";
import { labelsForRun, outputKind } from "@/modules/maker/lib/outputUnit";
import type { RunActionHandle } from "@/modules/maker/lib/runActionHandle";
import { runDay } from "@/modules/maker/lib/runDay";
import { finishDay, startDay } from "@/modules/maker/lib/runTimeline";
import { weekDay } from "@/modules/maker/lib/weekDay";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** The days a closed run took, start to finish. */
function runSpanWords(
  t: TFunction<"maker">,
  order: ProductionOrder,
  locale: string,
): string {
  const start = startDay(order);
  const finish = finishDay(order);
  if (start && finish && start !== finish) {
    return t("finished.fromTo", {
      from: weekDay(start, locale),
      to: weekDay(finish, locale),
    });
  }
  return weekDay(finish ?? runDay(order).day, locale, "long");
}

/**
 * The page of a run that is over: finished, taken back or cancelled. The result
 * stands against the recipe first, then how it was made, and each ingredient
 * once.
 */
export function ClosedRun({ order }: { order: ProductionOrder }) {
  const { t, i18n } = useTranslation("maker");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("maker");
  const canManage = useCanManage("maker");
  const home = useIsHomeProfile();
  const isPhone = useRecordOnPhone();
  const { data: uomCategories } = useUoms();
  const kind = outputKind(uomCategories, order.output_uom_symbol);
  const measured = kind !== "count";

  const reverse = useRef<RunActionHandle>(null);
  const goodBatch = useRef<GoodBatchHandle>(null);
  const hold = useBatchHold(order);
  // The header is set once per change of the run, and calls the latest of these.
  const holdRef = useRef(hold);
  useEffect(() => {
    holdRef.current = hold;
  });
  const [printing, setPrinting] = useState<string[] | null>(null);
  const [showMoves, setShowMoves] = useState(false);
  const printOne = useCallback((lotId: string) => setPrinting([lotId]), []);

  const { canHold, canRelease } = hold;
  useEffect(() => {
    setHeader({
      title: order.output_template_name ?? t("finished.title"),
      subtitle: runSpanWords(t, order, i18n.language),
      subtitleOnPhone: true,
      backTo: "/maker/production",
      statusBadge: (
        <span className="inline-flex items-center gap-1.5">
          <ProductionStatusBadge status={order.status} />
          {order.good_batch && (
            <Star
              size={16}
              role="img"
              aria-label={t("goodBatch.marked")}
              className="shrink-0 fill-current text-on-warning"
              data-testid="maker-good-batch-mark"
            />
          )}
        </span>
      ),
      actions: (
        <ClosedRunActions
          order={order}
          canHold={canHold}
          canRelease={canRelease}
          onPrint={setPrinting}
          onMakeAgain={() => goodBatch.current?.open()}
          onToggleGood={() => goodBatch.current?.toggleGood()}
          onShowMoves={() => setShowMoves(true)}
          onHold={() => holdRef.current.ask()}
          onRelease={() => holdRef.current.release()}
          onReverse={() => reverse.current?.open()}
        />
      ),
    });
  }, [order, t, i18n.language, setHeader, canHold, canRelease]);

  const completed = order.status === "COMPLETED";
  const result = completed && (
    <RunResult order={order} measured={measured} isPhone={isPhone} />
  );
  const timeline = (
    <RunTimeline order={order} outputKind={kind} isPhone={isPhone} />
  );
  const notes = (
    <RunNotesAndPhotos order={order} canWrite={canWrite} isPhone={isPhone} />
  );
  const ingredients = <RunIngredientsCard order={order} isPhone={isPhone} />;
  const label = (
    <RunLabelCard order={order} isPhone={isPhone} onPrint={printOne} />
  );
  const state = (
    <>
      {order.status === "REVERSED" && (
        <Card className="p-4 text-sm text-on" data-testid="maker-run-undone">
          {t("finished.undone")}
        </Card>
      )}
      {order.status === "CANCELLED" && order.cancel_reason && (
        <Card className="p-4 border-red-100 bg-red-50/50">
          <div className="text-xs text-on-muted mb-1">
            {t("detail.cancelReason")}
          </div>
          <p className="text-sm text-on whitespace-pre-wrap">
            {order.cancel_reason}
          </p>
        </Card>
      )}
    </>
  );

  return (
    <>
      {isPhone ? (
        <div className="space-y-4">
          {state}
          {result}
          {notes}
          {timeline}
          {ingredients}
          {label}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-start lg:gap-8">
          <div className="min-w-0 space-y-6">
            {state}
            {result}
            {timeline}
            {notes}
          </div>
          <div className="min-w-0 space-y-4">
            {ingredients}
            {label}
          </div>
        </div>
      )}

      {(canWrite || canManage) && (
        <ReverseRunAction orderId={order.id} handle={reverse} />
      )}
      <GoodBatchActions order={order} handle={goodBatch} />
      {hold.dialog}
      {printing && (
        <BarcodeLabelSheet
          target={{ lotIds: printing }}
          initialCopies={labelsForRun(order, measured)}
          title={
            home ? t("batches.card.jarLabelsTitle") : t("finished.labelsTitle")
          }
          onClose={() => setPrinting(null)}
        />
      )}
      <Sheet
        open={showMoves}
        onClose={() => setShowMoves(false)}
        maxWidth="lg"
        aria-labelledby="run-moves-title"
      >
        <SheetHeader
          title={<span id="run-moves-title">{t("detail.stockMoves")}</span>}
          onClose={() => setShowMoves(false)}
        />
        <SheetBody className="p-5">
          {showMoves && (
            <OrderStockMoves orderId={order.id} empty={t("finished.noMoves")} />
          )}
        </SheetBody>
      </Sheet>
    </>
  );
}
