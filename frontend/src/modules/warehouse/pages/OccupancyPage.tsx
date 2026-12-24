import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { buttonVariants } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { QueryFailure, StaleRecordNotice } from "@/components/ui/QueryResult";
import { StatStrip, useBackToScreen, type StatItem } from "@/module-sdk";
import LoadingSpinner from "@/components/LoadingSpinner";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { queryKeys } from "@/hooks/queries/keys";
import {
  putawayCapacityApi,
  type PutawayOccupancyOverview,
} from "@/modules/warehouse/api/putaway";
import {
  ShelfSettingsSheet,
  type ShelfSettingsTarget,
} from "@/modules/warehouse/components/ShelfSettingsSheet";
import {
  OccupancyFindings,
  useOccupancyNarrowing,
  type OccupancyNarrowing,
} from "@/modules/warehouse/components/occupancy/OccupancyFindings";
import {
  OccupancyRows,
  ShelfContents,
  type OccupancyLevelState,
} from "@/modules/warehouse/components/occupancy/OccupancyLevel";
import { OccupancyMap } from "@/modules/warehouse/components/occupancy/OccupancyMap";
import { OccupancyTree } from "@/modules/warehouse/components/occupancy/OccupancyTree";
import { useShelfEntries } from "@/modules/warehouse/hooks/useOccupancyLookups";
import {
  childrenOf,
  matchingNodes,
  parentOf,
  pathOf,
  visibleNodeIds,
  visibleNodes,
  type OccupancyNode,
} from "@/modules/warehouse/components/occupancy/occupancyModel";
import { insideText } from "@/modules/warehouse/components/occupancy/occupancyText";

type View = "list" | "grid";

const NO_FOLDS: Set<string> = new Set();
const START = "/warehouse/occupancy";

/**
 * The page's name and the way up.
 *
 * On a phone's level the title is the location, under a link naming the one
 * above it. The link lands on what it names: it pops the entry the reader came
 * down from, and takes the place of this one where that entry is the list of a
 * search — keeping the note that says so, since the list is still behind it.
 */
function useOccupancyHeader(
  level: OccupancyNode | null,
  byId: Map<string, OccupancyNode>,
) {
  const { t } = useTranslation("warehouse");
  const { setHeader } = useModulePageHeader();
  const navigate = useNavigate();
  const location = useLocation();
  const parent = level && parentOf(byId, level);
  const up = parent ? `${START}/${parent.location_id}` : START;
  const popOrReplace = useBackToScreen(up);
  const state = location.state as OccupancyLevelState | null;
  const goUp = () => {
    if (state?.fromResults) navigate(up, { replace: true, state });
    else popOrReplace();
  };
  // The header holds the way up from the render that set it; the entry it is
  // about is the one on screen when the link is tapped.
  const latestGoUp = useRef(goUp);
  useEffect(() => {
    latestGoUp.current = goUp;
  });

  useEffect(() => {
    if (!level) {
      setHeader({
        title: t("occupancy.title"),
        subtitle: t("occupancy.subtitle"),
      });
      return;
    }
    setHeader({
      title: level.name,
      subtitle: level.summary
        ? insideText(level.summary, t, { withLimit: true })
        : undefined,
      subtitleOnPhone: true,
      parent: {
        label: parent?.name ?? t("occupancy.title"),
        to: up,
        onSelect: () => latestGoUp.current(),
      },
    });
  }, [level, parent, up, t, setHeader]);
}

/**
 * Every warehouse and shelf on one screen: a tree with a fill bar per
 * location, and a heat map of the same data, with a "where is…" search that
 * works in both.
 *
 * The server answers with the whole floor in walk order and the roll-ups
 * already added, so this screen filters and folds a list it was given and
 * never adds up shelves itself. The floor's answer carries each shelf's fill,
 * not every product on it: the products of a shelf the reader opens are read
 * then, and a search asks the server where the products it names lie.
 *
 * The tree and the map are for a wide screen. A phone shows one level at a
 * time, and the address says which, so Back, a reload and a link all keep it;
 * a search or a filter there answers from the whole warehouse, as a flat list.
 */
export default function OccupancyPage() {
  const { t } = useTranslation("warehouse");
  const { locationId } = useParams();
  const wide = useMediaQuery("(min-width: 768px)");
  const narrowing = useOccupancyNarrowing();

  const {
    data: overview,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.documents.putawayOccupancyOverview,
    queryFn: () => putawayCapacityApi.occupancyOverview(),
  });

  const nodes = useMemo(() => overview?.nodes ?? [], [overview]);
  const byId = useMemo(
    () => new Map(nodes.map((node) => [node.location_id, node])),
    [nodes],
  );
  // What a search or a filter finds is not one level's, whatever the address.
  const levelId = wide || narrowing.narrowed ? undefined : locationId;
  const level = (levelId && byId.get(levelId)) || null;
  useOccupancyHeader(level, byId);

  if (isError && !overview) {
    return (
      <QueryFailure
        error={error}
        message={t("errors.loadOccupancyFailed")}
        onRetry={() => void refetch()}
      />
    );
  }
  if (!overview) return <LoadingSpinner />;
  // A failed refresh leaves the level, and the limits open over it, in place.
  const stale = (
    <StaleRecordNotice error={error} onRetry={() => void refetch()} />
  );
  if (nodes.length === 0) {
    return (
      <>
        {stale}
        <EmptyState
          title={t("occupancy.empty_state.title")}
          description={t("occupancy.empty_state.description")}
        />
      </>
    );
  }
  if (levelId && !level) {
    return (
      <>
        {stale}
        <LocationNotFound />
      </>
    );
  }

  const floor = { nodes, byId, narrowing };
  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="warehouse" />
      {stale}
      {(wide || !locationId) && <FloorSummary totals={overview.totals} />}
      {wide ? (
        <WholeFloor {...floor} />
      ) : (
        <FloorLevel level={level} {...floor} />
      )}
    </div>
  );
}

interface FloorProps {
  nodes: OccupancyNode[];
  byId: Map<string, OccupancyNode>;
  narrowing: OccupancyNarrowing;
}

/** A wide screen: the whole warehouse at once, as a tree or as a map. */
function WholeFloor({ nodes, byId, narrowing }: FloorProps) {
  const canWrite = useCanWrite("warehouse");
  const canWriteStorages = useCanWrite("locations");
  const [view, setView] = useState<View>("list");
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [target, setTarget] = useState<ShelfSettingsTarget | null>(null);
  const { filter, hits } = narrowing;

  const shelves = useShelfEntries(
    pickedId ? [...opened, pickedId] : [...opened],
  );
  const visible = useMemo(
    () => visibleNodeIds(nodes, filter, hits),
    [nodes, filter, hits],
  );
  // A search lays out the way to every shelf it found: a fold must not hide
  // the answer. `visible` already holds only those shelves and their parents.
  // Until the server has answered there is no answer to lay out, and the
  // folds stay as the reader left them.
  const shownFolds = hits ? NO_FOLDS : folded;
  const treeRows = useMemo(
    () => visibleNodes(nodes, visible, shownFolds),
    [nodes, visible, shownFolds],
  );
  const filteredNodes = useMemo(
    () => (visible ? nodes.filter((n) => visible.has(n.location_id)) : nodes),
    [nodes, visible],
  );

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const openSettings = (node: {
    location_id: string;
    name: string;
    sequence: number | null;
  }) =>
    setTarget({
      id: node.location_id,
      name: node.name,
      sequence: node.sequence,
      full_path: pathOf(byId, byId.get(node.location_id)!),
    });

  return (
    <>
      <OccupancyFindings
        narrowing={narrowing}
        shelves={shelfCount(filteredNodes)}
        legend
        viewToggle={{ mode: view, onChange: setView }}
      >
        {view === "list" ? (
          <OccupancyTree
            nodes={treeRows}
            folded={shownFolds}
            opened={opened}
            entries={shelves.entries}
            failures={shelves.failures}
            hits={hits}
            onToggleFold={(id) => setFolded((s) => toggle(s, id))}
            onToggleOpen={(id) => setOpened((s) => toggle(s, id))}
            onOpenSettings={openSettings}
          />
        ) : (
          <OccupancyMap
            nodes={filteredNodes}
            byId={byId}
            hits={hits}
            pickedId={pickedId}
            pickedEntries={pickedId ? shelves.entries.get(pickedId) : undefined}
            pickedFailure={
              pickedId ? shelves.failures.get(pickedId) : undefined
            }
            onPick={setPickedId}
            onOpenSettings={openSettings}
          />
        )}
      </OccupancyFindings>

      {target && (
        <ShelfSettingsSheet
          location={target}
          canWrite={canWrite}
          canWriteStorages={canWriteStorages}
          onClose={() => setTarget(null)}
        />
      )}
    </>
  );
}

/**
 * A phone: the locations directly inside one (`level`, or the top-level ones),
 * under what stands on that location itself — or, for a search or a filter,
 * every location that answers it.
 */
function FloorLevel({
  nodes,
  byId,
  narrowing,
  level,
}: FloorProps & { level: OccupancyNode | null }) {
  const { narrowed, searching, filter, hits } = narrowing;
  const rows = useMemo(
    () =>
      narrowed
        ? matchingNodes(nodes, filter, hits)
        : childrenOf(nodes, byId, level?.location_id ?? null),
    [narrowed, nodes, byId, filter, hits, level],
  );
  const contents = level?.cell && (
    <ShelfContents
      key={level.location_id}
      node={level}
      cell={level.cell}
      path={pathOf(byId, level)}
    />
  );
  // A shelf has nothing inside to search or to filter.
  if (level && !level.has_children) return contents;

  const counted = narrowed ? rows : nodes;
  return (
    <OccupancyFindings
      narrowing={narrowing}
      shelves={level || searching ? undefined : shelfCount(counted)}
      legend={!level}
    >
      {searching ? (
        <LoadingSpinner />
      ) : (
        <>
          {contents}
          <OccupancyRows
            nodes={rows}
            found={narrowed ? { byId, hits } : undefined}
          />
        </>
      )}
    </OccupancyFindings>
  );
}

const shelfCount = (nodes: OccupancyNode[]) =>
  nodes.filter((node) => node.cell !== null).length;

/** What the screen is for, and the whole warehouse in five figures. */
function FloorSummary({
  totals,
}: {
  totals: PutawayOccupancyOverview["totals"];
}) {
  const { t } = useTranslation("warehouse");
  const figures: StatItem[] = [
    {
      key: "shelves",
      label: t("occupancy.counters.shelves"),
      value: totals.shelves,
    },
    {
      key: "withLimit",
      label: t("occupancy.counters.withLimit"),
      value: totals.with_limit,
    },
    {
      key: "full",
      label: t("occupancy.counters.full"),
      value: totals.full,
      tone: "warning",
    },
    {
      key: "over",
      label: t("occupancy.counters.over"),
      value: totals.over,
      tone: "danger",
    },
    {
      key: "empty",
      label: t("occupancy.counters.empty"),
      value: totals.empty,
    },
  ];
  return (
    <>
      <p className="max-w-3xl text-sm text-on-secondary">
        {t("occupancy.intro")}{" "}
        <Link
          to="/warehouse/location-settings"
          className="font-medium text-on-primary hover:underline"
        >
          {t("occupancy.settingsLink")}
        </Link>
      </p>
      <StatStrip items={figures} />
    </>
  );
}

/** The address names a location that is not on the floor. */
function LocationNotFound() {
  const { t } = useTranslation("warehouse");
  return (
    <EmptyState
      title={t("occupancy.level.notFound.title")}
      description={t("occupancy.level.notFound.description")}
      primaryAction={
        <Link to={START} replace className={buttonVariants()}>
          {t("occupancy.level.notFound.action")}
        </Link>
      }
    />
  );
}
