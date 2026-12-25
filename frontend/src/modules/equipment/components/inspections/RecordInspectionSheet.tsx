import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ClipboardCheck } from "lucide-react";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { DateInput } from "@/components/ui/DateInput";
import { FormSheetFooter } from "@/module-sdk";
import { Input } from "@/components/ui/Input";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { Textarea } from "@/components/ui/Textarea";
import { DiscardDraftDialog, useDiscardGuard } from "@/module-sdk";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatMoney, formatNumberLocale } from "@/utils/formatters";
import { formatDate } from "@/utils/helpers";
import type {
  InspectionRecordResult,
  InspectionResult,
  InspectionTerm,
} from "@/modules/equipment/api/equipment_inspections";
import { useRecordInspection } from "@/modules/equipment/hooks/useInspections";
import { costShares, recordKey } from "@/modules/equipment/lib/inspectionDates";
import { bulkFailureDetail } from "@/modules/equipment/components/bulkOutcome";
import { AttachmentField } from "./AttachmentField";
import { DueBadge } from "./DueBadge";
import { RecordOutcomeNotes } from "./RecordOutcomeNotes";
import { useRecordForm } from "./useRecordForm";
import { useTermName } from "./useTermName";

type EntryError = InspectionRecordResult["errors"][number];

const assetCount = (terms: readonly InspectionTerm[]) =>
  new Set(terms.map((term) => term.item_id)).size;

/** Which term, or how many assets, the form covers. */
function Covered({ terms }: { terms: readonly InspectionTerm[] }) {
  const { t } = useTranslation("equipment");
  const { asset, assetAndPlan } = useTermName(terms);
  if (terms.length === 1) {
    const [term] = terms;
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-raised px-4 py-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold text-on">
            {term.plan_name}
          </p>
          <p className="break-words text-xs text-on-muted">
            {[
              asset(term),
              t("inspections.term_on", { date: formatDate(term.due_date) }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <DueBadge failed={term.failed} daysLeft={term.days_left} />
      </div>
    );
  }
  return (
    <div className="rounded-xl bg-surface-raised px-4 py-3">
      <p className="text-sm font-semibold text-on">
        {t("inspections.covers_assets", { count: assetCount(terms) })}
      </p>
      <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto">
        {terms.map((term) => (
          <li
            key={`${term.plan_id}:${term.item_id}`}
            className="break-words text-xs text-on-muted"
          >
            {assetAndPlan(term)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The entries the server refused, each with its reason. */
function Refused({
  errors,
  saved,
  terms,
}: {
  errors: EntryError[];
  saved: number;
  terms: readonly InspectionTerm[];
}) {
  const { t } = useTranslation("equipment");
  const { assetAndPlan } = useTermName(terms);
  const name = (error: EntryError) => {
    const term = terms.find(
      (row) => row.item_id === error.item_id && row.plan_id === error.plan_id,
    );
    return term ? assetAndPlan(term) : error.item_id;
  };
  return (
    <div role="alert" className="rounded-xl bg-red-50 px-4 py-3">
      <p className="text-sm font-semibold text-on-danger">
        {t("list.bulk_done", { count: saved })},{" "}
        {t("list.bulk_failed", { count: errors.length })}
      </p>
      <ul className="mt-1 space-y-1">
        {errors.map((error) => (
          <li
            key={`${error.plan_id}:${error.item_id}`}
            className="break-words text-xs text-on-secondary"
          >
            {name(error)} — {error.error}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One visit, recorded against one term or several: one result, day, performer,
 * note and file, the cost split evenly over the entries.
 */
export function RecordInspectionSheet({
  terms,
  onClose,
}: {
  terms: readonly InspectionTerm[];
  /** `saved` is true when at least one entry was written. */
  onClose: (saved: boolean) => void;
}) {
  const { t, i18n } = useTranslation(["equipment", "common"]);
  const currency = useOrganizationCurrency();
  const form = useRecordForm(terms);
  const { asset } = useTermName(terms);
  const record = useRecordInspection();
  // One key for as long as the form is open: what a first attempt saved, a
  // second does not save again.
  const [key] = useState(recordKey);
  const [report, setReport] = useState<InspectionRecordResult | null>(null);
  const [asked, setAsked] = useState(false);

  // With part of the batch saved, the rest has to go under the same answers.
  const locked = (report?.success_count ?? 0) > 0;
  const heading = t("inspections.record");
  const discard = useDiscardGuard(
    form.dirty && !locked,
    () => onClose(locked),
    heading,
  );

  const shares =
    terms.length > 1 && Number(form.cost) > 0
      ? costShares(Number(form.cost), terms.length)
      : [];
  const money = (amount: number) =>
    formatMoney(amount, currency, i18n.language);
  const share =
    shares.length === 0
      ? null
      : shares[0] === shares[shares.length - 1]
        ? money(shares[0])
        : `${money(shares[shares.length - 1])} – ${money(shares[0])}`;

  const submit = () => {
    setAsked(true);
    if (!form.result || !form.performedAt || record.isPending) return;
    record.mutate(
      {
        entries: terms,
        result: form.result,
        performed_at: form.performedAt,
        record_key: key,
        cost: form.cost || undefined,
        currency: form.cost ? currency : undefined,
        performed_by: form.performedBy.trim() || undefined,
        note: form.note.trim() || undefined,
        file: form.file ?? undefined,
      },
      {
        onSuccess: (outcome) => {
          if (outcome.errors.length === 0) {
            toast.success(
              t("inspections.recorded", { count: outcome.success_count }),
            );
            onClose(true);
            return;
          }
          setReport(outcome);
          toast.warning(
            `${t("list.bulk_done", { count: outcome.success_count })}, ${t(
              "list.bulk_failed",
              { count: outcome.errors.length },
            )}`,
            {
              description: bulkFailureDetail(
                outcome.errors,
                new Map(terms.map((x) => [x.item_id, asset(x)])),
                (count) => t("list.bulk_failed_more", { count }),
              ),
            },
          );
        },
      },
    );
  };

  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="lg"
      fullBleedOnMobile
      aria-label={heading}
    >
      <SheetHeader
        title={
          <span className="flex items-center gap-2">
            <ClipboardCheck size={18} className="text-primary-600" />
            {heading}
          </span>
        }
        onClose={discard.requestClose}
      />
      <SheetBody className="px-5 py-4">
        <fieldset
          disabled={locked || record.isPending}
          className="min-w-0 space-y-4"
        >
          <Covered terms={terms} />

          <ChoiceGroup
            label={t("inspections.result")}
            required
            layout="pair"
            value={form.result}
            onChange={(id) => form.setResult(id as InspectionResult)}
            error={
              asked && !form.result
                ? t("inspections.result_required")
                : undefined
            }
            options={[
              { id: "PASSED", label: t("inspections.passed") },
              {
                id: "FAILED",
                label: t("inspections.failed"),
                selectedClassName: "border-current bg-red-50 text-on-danger",
              },
            ]}
          />
          {terms.length > 1 && (
            <p className="text-xs text-on-muted">
              {t("inspections.failed_one_apart")}
            </p>
          )}

          <div className="field-row grid grid-cols-2 gap-3">
            <DateInput
              label={t("inspections.date")}
              value={form.performedAt}
              onChange={form.setPerformedAt}
              max={form.today}
              required
              error={
                asked && !form.performedAt
                  ? t("maintenance.performed_at_required")
                  : undefined
              }
            />
            <Input
              label={
                terms.length > 1
                  ? t("inspections.visit_cost")
                  : t("maintenance.cost")
              }
              type="number"
              min="0"
              step="0.01"
              value={form.cost}
              onChange={(e) => form.setCost(e.target.value)}
              placeholder={formatNumberLocale(0, 2)}
              rightIcon={
                currency ? (
                  <span className="text-xs text-on-muted">{currency}</span>
                ) : undefined
              }
            />
          </div>
          {share && (
            <p data-testid="cost-share" className="text-xs text-on-muted">
              {t("inspections.cost_share", {
                count: terms.length,
                amount: share,
              })}
            </p>
          )}

          <Input
            label={t("inspections.performed_by")}
            value={form.performedBy}
            onChange={(e) => form.setPerformedBy(e.target.value)}
            maxLength={255}
          />
          <Textarea
            label={t("inspections.note")}
            value={form.note}
            onChange={(e) => form.setNote(e.target.value)}
            placeholder={t("inspections.note_placeholder")}
            rows={3}
          />
          <AttachmentField file={form.file} onChange={form.setFile} />

          <RecordOutcomeNotes
            terms={terms}
            failed={form.result === "FAILED"}
            performedAt={form.performedAt}
          />
        </fieldset>
        {report && (
          <div className="mt-4">
            <Refused
              errors={report.errors}
              saved={report.success_count}
              terms={terms}
            />
          </div>
        )}
      </SheetBody>
      <FormSheetFooter
        isPending={record.isPending}
        lineCount={0}
        cancelText={
          locked ? t("common:actions.close") : t("common:actions.cancel")
        }
        submitText={
          report ? t("common:actions.retry") : t("inspections.record")
        }
        onCancel={discard.requestClose}
        onSubmit={submit}
      />
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}
