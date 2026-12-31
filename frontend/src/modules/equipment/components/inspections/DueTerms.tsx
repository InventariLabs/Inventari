import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Checkbox } from "@/components/ui/Checkbox";
import { Table, Th } from "@/module-sdk";
import { TableOrCards } from "@/module-sdk";
import { formatDate } from "@/utils/helpers";
import type { InspectionTerm } from "@/modules/equipment/api/equipment_inspections";
import { useLocationLabel } from "@/modules/equipment/hooks/useLocationLabel";
import { DueBadge } from "./DueBadge";
import { termKey } from "./termKey";
import { useTermName } from "./useTermName";

interface DueTermsProps {
  terms: readonly InspectionTerm[];
  canWrite: boolean;
  selected: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onToggleAll: () => void;
  onRecord: (term: InspectionTerm) => void;
}

/** The name a row's controls go by: the asset, told apart, and its plan. */
function useControlName(terms: readonly InspectionTerm[]) {
  const { t } = useTranslation("equipment");
  const { asset } = useTermName(terms);
  return (term: InspectionTerm) =>
    t("inspections.term_name", { asset: asset(term), plan: term.plan_name });
}

function TermTable({
  terms,
  canWrite,
  selected,
  onToggle,
  onToggleAll,
  onRecord,
}: DueTermsProps) {
  const { t } = useTranslation("equipment");
  const controlName = useControlName(terms);
  const locationLabel = useLocationLabel(terms.map((x) => x.location_id));
  const all = terms.every((term) => selected.has(termKey(term)));

  return (
    <Card className="overflow-hidden">
      <div className="relative overflow-x-auto">
        <Table caption={t("inspections.title")} className="min-w-[760px]">
          <thead>
            <tr>
              {canWrite && (
                <Th className="w-10">
                  <Checkbox
                    touchTarget
                    checked={all}
                    onChange={onToggleAll}
                    aria-label={t("actions.select_all")}
                  />
                </Th>
              )}
              <Th>{t("inspections.columns.asset")}</Th>
              <Th>{t("inspections.columns.place")}</Th>
              <Th>{t("inspections.columns.plan")}</Th>
              <Th sort="asc">{t("inspections.columns.due")}</Th>
              <Th>{t("inspections.columns.performer")}</Th>
              {canWrite && (
                <Th>
                  <span className="sr-only">{t("inspections.record")}</span>
                </Th>
              )}
            </tr>
          </thead>
          <tbody>
            {terms.map((term) => (
              <tr
                key={termKey(term)}
                className="border-b border-border last:border-0 hover:bg-surface-muted"
              >
                {canWrite && (
                  <td className="px-4 py-2">
                    <Checkbox
                      touchTarget
                      checked={selected.has(termKey(term))}
                      onChange={() => onToggle(termKey(term))}
                      aria-label={t("list.select_item", {
                        name: controlName(term),
                      })}
                    />
                  </td>
                )}
                <td className="px-4 py-2">
                  <Link
                    to={`/equipment/${term.item_id}?tab=maintenance`}
                    className="row-name font-semibold text-on hover:underline"
                  >
                    {term.item_name}
                  </Link>
                  {(term.serial_number || term.asset_tag) && (
                    <span className="ml-2 font-mono text-xs text-on-muted">
                      {term.serial_number ?? `#${term.asset_tag}`}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-on-secondary">
                  {locationLabel(term.location_id, term.location_name) ?? "—"}
                </td>
                <td className="px-4 py-2 text-on">{term.plan_name}</td>
                <td className="px-4 py-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="tabular-nums text-on">
                      {formatDate(term.due_date)}
                    </span>
                    <DueBadge failed={term.failed} daysLeft={term.days_left} />
                  </span>
                </td>
                <td className="px-4 py-2 text-on-secondary">
                  {term.usual_performer ?? "—"}
                </td>
                {canWrite && (
                  <td className="px-4 py-2 text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      className="whitespace-nowrap"
                      onClick={() => onRecord(term)}
                      aria-label={t("inspections.record_named", {
                        name: controlName(term),
                      })}
                    >
                      {t("inspections.record")}
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </Card>
  );
}

/** Phone list: the row records, the tick gathers terms into one record. */
function TermCards({
  terms,
  canWrite,
  selected,
  onToggle,
  onRecord,
}: DueTermsProps) {
  const { t } = useTranslation("equipment");
  const { identifier } = useTermName(terms);
  const controlName = useControlName(terms);
  const body = (term: InspectionTerm) => (
    <>
      <span className="min-w-0 flex-1 basis-36">
        <span className="row-name block text-sm font-semibold text-on">
          {term.item_name}
        </span>
        <span className="block break-words text-xs text-on-muted">
          {[identifier(term), term.plan_name, formatDate(term.due_date)]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
      {/* The badge goes under a name it would otherwise squeeze. */}
      <span className="shrink-0">
        <DueBadge failed={term.failed} daysLeft={term.days_left} />
      </span>
    </>
  );
  const rowClass =
    "flex min-h-touch min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 py-3 pr-3 text-left";

  return (
    <Card className="divide-y divide-border overflow-hidden">
      {terms.map((term) => (
        <div
          key={termKey(term)}
          data-testid="inspection-term-card"
          className="flex items-center"
        >
          {canWrite ? (
            <>
              <div className="flex shrink-0 items-center px-1">
                <Checkbox
                  touchTarget
                  checked={selected.has(termKey(term))}
                  onChange={() => onToggle(termKey(term))}
                  aria-label={t("list.select_item", {
                    name: controlName(term),
                  })}
                />
              </div>
              <Button
                variant="ghost"
                size="row"
                className="min-w-0 flex-1 flex-wrap gap-y-1 rounded-none pl-0 font-normal focus-visible:ring-inset"
                onClick={() => onRecord(term)}
              >
                {body(term)}
                {/* The name is what the row shows, then what a tap does. */}
                <span className="sr-only">{t("inspections.record")}</span>
              </Button>
            </>
          ) : (
            <Link
              to={`/equipment/${term.item_id}?tab=maintenance`}
              className={`${rowClass} pl-3`}
            >
              {body(term)}
            </Link>
          )}
        </div>
      ))}
    </Card>
  );
}

/** The terms, soonest first, as a table or as the phone's cards. */
export function DueTerms(props: DueTermsProps) {
  return (
    <TableOrCards
      table={<TermTable {...props} />}
      cards={<TermCards {...props} />}
    />
  );
}
