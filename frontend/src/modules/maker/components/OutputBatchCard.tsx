import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ClipboardList, Pause, Play, Printer } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { formatDate } from "@/utils/formatters";
import { BarcodeLabelSheet } from "@/modules/shared/components/BarcodeLabelSheet";
import {
  BatchStatusNote,
  useBatchHold,
} from "@/modules/maker/components/BatchHold";
import { useIsHomeProfile } from "@/module-sdk";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import { HoldNote } from "@/modules/maker/components/HoldNote";
import { runBatches } from "@/modules/maker/lib/runBatches";
import { labelsForRun, outputKind } from "@/modules/maker/lib/outputUnit";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * The batch an open run has filed output under, with its labels, record, hold
 * and release. At home the batch code is shown small and nothing asks the
 * reader to manage it.
 */
export function OutputBatchCard({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const home = useIsHomeProfile();
  const hold = useBatchHold(order);
  const { data: uomCategories } = useUoms();
  const [printing, setPrinting] = useState<string | null>(null);
  const batches = runBatches(order);
  if (batches.length === 0) return null;
  const measured =
    outputKind(uomCategories, order.output_uom_symbol) !== "count";
  const several = batches.length > 1;

  return (
    <Card className="p-4 space-y-3" data-testid="maker-output-batch-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="text-xs uppercase tracking-widest text-on-muted font-medium">
            {home ? t("batches.card.titleHome") : t("batches.card.title")}
          </h2>
          {!several && (
            <p
              className={
                home
                  ? "text-xs text-on-muted font-mono"
                  : "text-sm md:text-base text-on font-semibold font-mono"
              }
              data-testid="maker-output-batch-code"
            >
              {home
                ? t("batches.card.codeHome", { code: batches[0].lot_name })
                : batches[0].lot_name}
            </p>
          )}
          {batches.map((batch) => (
            <HoldNote
              key={batch.lot_id}
              batch={batch}
              className="text-xs text-amber-700 dark:text-amber-400"
            />
          ))}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            <dt className="text-on-muted">{t("batches.card.madeOn")}</dt>
            <dd className="text-on">
              {order.production_date ? formatDate(order.production_date) : "—"}
            </dd>
            {!several && (
              <>
                <dt className="text-on-muted">
                  {t("batches.bestBeforeLabel")}
                </dt>
                <dd className="text-on" data-testid="maker-output-best-before">
                  {batches[0].best_before
                    ? formatDate(batches[0].best_before)
                    : "—"}
                </dd>
              </>
            )}
          </dl>
          {several && (
            <ul
              className="space-y-1 text-sm"
              data-testid="maker-output-batches"
            >
              {batches.map((batch) => (
                <li
                  key={batch.lot_id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1"
                >
                  <span className="font-mono text-on">{batch.lot_name}</span>
                  <span className="text-on-muted">
                    {t("batches.bestBeforeLabel")}:{" "}
                    {batch.best_before ? formatDate(batch.best_before) : "—"}
                  </span>
                  <BatchStatusNote status={batch.status} />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`${t("batches.card.printLabels")}: ${batch.lot_name}`}
                    title={`${t("batches.card.printLabels")}: ${batch.lot_name}`}
                    onClick={() => setPrinting(batch.lot_id)}
                    data-testid="maker-print-batch-labels"
                  >
                    <Printer size={16} />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {!several && <BatchStatusNote status={batches[0].status} />}
      </div>
      <div className="flex flex-wrap gap-2">
        {!several && (
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Printer size={16} />}
            onClick={() => setPrinting(batches[0].lot_id)}
            data-testid="maker-print-batch-labels"
          >
            {home
              ? t("batches.card.printJarLabels")
              : t("batches.card.printLabels")}
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          leftIcon={<ClipboardList size={16} />}
          onClick={() => navigate(`/maker/production/${order.id}/record`)}
          data-testid="maker-open-batch-record"
        >
          {t("batches.card.record")}
        </Button>
        {hold.canHold && (
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Pause size={16} />}
            onClick={hold.ask}
            disabled={hold.holding}
            data-testid="maker-hold-batch"
          >
            {t("batches.card.hold")}
          </Button>
        )}
        {hold.canRelease && (
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Play size={16} />}
            onClick={hold.release}
            isLoading={hold.releasing}
            data-testid="maker-release-batch"
          >
            {t("batches.card.release")}
          </Button>
        )}
      </div>
      {printing && (
        <BarcodeLabelSheet
          target={{ lotIds: [printing] }}
          initialCopies={labelsForRun(order, measured)}
          title={home ? t("batches.card.jarLabelsTitle") : undefined}
          onClose={() => setPrinting(null)}
        />
      )}
      {hold.dialog}
    </Card>
  );
}
