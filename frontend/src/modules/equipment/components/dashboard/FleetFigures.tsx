import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2 } from "lucide-react";
import {
  AttentionUnavailable,
  Button,
  CardLink,
  FigureRows,
  FigureTabs,
  QueryFailure,
  sortBySeverity,
  type AttentionItem,
  type AttentionUnavailableState,
  type FigureRow,
  type FigureTab,
} from "@/module-sdk";
import { formatDate } from "@/utils/helpers";
import type { OverdueAssignmentItem } from "@/modules/equipment/api/equipment_assignments";
import {
  getEquipmentMeta,
  unitIdentifier,
} from "@/modules/equipment/components/assetUtils";
import { unitTitle } from "@/modules/equipment/components/dashboard/fleetAttention";
import { useActiveAssignments } from "@/modules/equipment/hooks/useEquipment";
import { useFleetAssets } from "@/modules/equipment/hooks/useFleetComposition";

/** Rows a list shows before "Show all"; the asset list holds the rest. */
const MAX_ROWS = 8;

export interface FleetFigureTotals {
  inFleet: number;
  checkedOut: number;
  inMaintenance: number;
  retired: number;
}

interface FleetFiguresProps {
  /** Undefined until the dashboard answers: the figures read as a dash. */
  totals: FleetFigureTotals | undefined;
  attention: readonly AttentionItem[];
  /** Some request behind `attention` has not answered yet. */
  loading: boolean;
  /** A request behind `attention` failed: the list says so, the count is a dash. */
  failure?: AttentionUnavailableState;
  /** Every late return, for the figure's note and the rows' reasons. */
  overdue: readonly OverdueAssignmentItem[];
}

/**
 * The equipment overview's one card: four figures — what needs attention,
 * what is checked out, what is in maintenance, and the size of the fleet —
 * and under them the list of whichever figure is selected. The fleet figure
 * opens the asset list instead.
 */
export function FleetFigures({
  totals,
  attention,
  loading,
  failure,
  overdue,
}: FleetFiguresProps) {
  const { t } = useTranslation("equipment");
  const [selected, setSelected] = useState("attention");

  // A count that did not arrive is a dash, never a zero, and a count built
  // from a request that failed is not a count either.
  const dash = (n: number | undefined) => n ?? "—";
  const counted = !loading && !failure;
  const tabs: FigureTab[] = [
    {
      key: "attention",
      label: t("common:dashboard.attention.partial"),
      value: counted ? attention.length : "—",
      tone: counted && attention.length > 0 ? "warning" : "default",
    },
    {
      key: "out",
      label: t("dashboard.active_assignments"),
      value: dash(totals?.checkedOut),
      tone: "info",
      note:
        overdue.length > 0
          ? t("dashboard.figures.overdue", { count: overdue.length })
          : undefined,
    },
    {
      key: "service",
      label: t("dashboard.in_maintenance"),
      value: dash(totals?.inMaintenance),
      tone: (totals?.inMaintenance ?? 0) > 0 ? "warning" : "muted",
    },
  ];

  return (
    <FigureTabs
      label={t("dashboard.figures.label")}
      tabs={tabs}
      value={selected}
      onValueChange={setSelected}
      // The list behind the link shows the retired assets too, so the note
      // names them and the two totals add up.
      link={{
        label: t("dashboard.total_assets"),
        value: dash(totals?.inFleet),
        note:
          totals && totals.retired > 0
            ? t("dashboard.summary.retired_total", { n: totals.retired })
            : undefined,
        href: "/equipment/assets",
      }}
    >
      {selected === "attention" ? (
        <AttentionPanel items={attention} loading={loading} failure={failure} />
      ) : selected === "out" ? (
        <CheckedOutPanel overdue={overdue} />
      ) : (
        <MaintenancePanel />
      )}
    </FigureTabs>
  );
}

function PanelSkeleton() {
  return (
    <div aria-busy="true" className="space-y-3 px-5 py-4">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-5 animate-pulse rounded bg-surface-inset" />
      ))}
    </div>
  );
}

function PanelText({ children }: { children: string }) {
  return <p className="px-5 py-6 text-sm text-on-secondary">{children}</p>;
}

function ShowAll({ count, onClick }: { count: number; onClick: () => void }) {
  const { t } = useTranslation("equipment");
  return (
    <div className="border-t border-border px-4 py-2">
      <Button variant="ghost" size="sm" onClick={onClick}>
        {t("common:dashboard.attention.showAll", { count })}
      </Button>
    </div>
  );
}

function AttentionPanel({
  items,
  loading,
  failure,
}: {
  items: readonly AttentionItem[];
  loading: boolean;
  failure?: AttentionUnavailableState;
}) {
  const { t } = useTranslation("equipment");
  const [showAll, setShowAll] = useState(false);
  const rows = sortBySeverity(items);
  const shown = showAll ? rows : rows.slice(0, MAX_ROWS);

  if (loading && !failure) return <PanelSkeleton />;
  return (
    <>
      {failure && (
        <AttentionUnavailable
          unavailable={failure}
          className="border-b border-border px-5 py-3"
        />
      )}
      {rows.length > 0 ? (
        <FigureRows rows={shown} />
      ) : (
        !failure && (
          <p className="flex items-center gap-2 px-5 py-6 text-sm text-on">
            <CheckCircle2
              size={18}
              className="shrink-0 text-on-success"
              aria-hidden="true"
            />
            {t("dashboard.attention.quiet")}
          </p>
        )
      )}
      {shown.length < rows.length && (
        <ShowAll count={rows.length} onClick={() => setShowAll(true)} />
      )}
    </>
  );
}

function CheckedOutPanel({
  overdue,
}: {
  overdue: readonly OverdueAssignmentItem[];
}) {
  const { t } = useTranslation("equipment");
  const { data, isPending, isError, error, refetch } = useActiveAssignments();
  const [showAll, setShowAll] = useState(false);

  if (isError) {
    return (
      <div className="px-5 py-4">
        <QueryFailure error={error} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (isPending) return <PanelSkeleton />;

  const late = new Map(overdue.map((o) => [o.item_id, o.days_overdue]));
  const rows: FigureRow[] = (data?.items ?? [])
    .map((a) => {
      const days = late.get(a.item_id);
      return {
        id: a.id,
        severity: days === undefined ? ("low" as const) : ("expired" as const),
        title: unitTitle(a.item_name, unitIdentifier(a)),
        reason:
          days === undefined
            ? undefined
            : days > 0
              ? t("dashboard.attention.return_overdue_days", { count: days })
              : t("dashboard.attention.return_overdue"),
        where: a.holder_name ?? a.partner_name ?? a.assigned_to_name,
        when: formatDate(a.checked_out_at),
        href: `/equipment/${a.item_id}`,
      };
    })
    // Late returns first; the list keeps its own order, newest out first,
    // within each group.
    .sort((a, b) => Number(!a.reason) - Number(!b.reason));
  if (rows.length === 0)
    return <PanelText>{t("assignments.no_active")}</PanelText>;

  const shown = showAll ? rows : rows.slice(0, MAX_ROWS);
  return (
    <>
      <FigureRows rows={shown} />
      <div className="flex items-center justify-between border-t border-border px-4 py-2">
        {shown.length < rows.length ? (
          <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
            {t("common:dashboard.attention.showAll", { count: rows.length })}
          </Button>
        ) : (
          <span />
        )}
        <CardLink
          to="/equipment/assets?checked_out=1"
          arrow
          className="text-xs"
        >
          {t("dashboard.journal.link")}
        </CardLink>
      </div>
    </>
  );
}

function MaintenancePanel() {
  const { t } = useTranslation("equipment");
  const { data, isPending, isError, error, refetch } = useFleetAssets();
  const [showAll, setShowAll] = useState(false);

  if (isError) {
    return (
      <div className="px-5 py-4">
        <QueryFailure error={error} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (isPending) return <PanelSkeleton />;

  const rows: FigureRow[] = (data ?? [])
    .filter((a) => getEquipmentMeta(a).status === "MAINTENANCE")
    .map((a) => {
      const meta = getEquipmentMeta(a);
      return {
        id: a.id,
        severity: "low" as const,
        title: unitTitle(a.name, meta.serial_number ?? meta.asset_tag),
        reason: t("dashboard.attention.in_service"),
        where: a.holder_name ?? a.location_name ?? undefined,
        href: `/equipment/${a.id}`,
      };
    });
  if (rows.length === 0) {
    return <PanelText>{t("dashboard.figures.none_in_service")}</PanelText>;
  }

  const shown = showAll ? rows : rows.slice(0, MAX_ROWS);
  return (
    <>
      <FigureRows rows={shown} />
      {shown.length < rows.length && (
        <ShowAll count={rows.length} onClick={() => setShowAll(true)} />
      )}
    </>
  );
}
