import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Move,
} from "lucide-react";
import { toast } from "sonner";
import { ActionMenu } from "@/module-sdk";
import { Card } from "@/components/ui/Card";
import { extractApiError } from "@/lib/errors";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { useBomTree, useMoveBomLine } from "@/modules/maker/hooks/useBom";
import { useCanManage } from "@/hooks/useCanWrite";
import { MakeFreshToggle } from "@/modules/maker/components/MakeFreshToggle";
import { YieldLossNote } from "@/modules/maker/components/YieldLossNote";
import type { BomTreeNode } from "@/modules/maker/types/maker";

interface BomTreeEditorProps {
  templateId: string;
  /** The recipe at the root (a variant's own); without it, the default one. */
  recipeId?: string;
}

function shortId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.slice(0, 8);
}

interface NodeRowProps {
  node: BomTreeNode;
  depth: number;
  onDragStart: (lineId: string) => void;
  onDropOnNode: (targetLineId: string) => void;
  /** Every line of the tree, where a line can be moved to from a menu. */
  lines: BomTreeNode[];
  onMove: (lineId: string, newParentTemplateId: string) => void;
  collapsed: Record<string, boolean>;
  toggleCollapse: (lineId: string) => void;
  canManage: boolean;
}

function NodeRow({
  node,
  depth,
  onDragStart,
  onDropOnNode,
  lines,
  onMove,
  collapsed,
  toggleCollapse,
  canManage,
}: NodeRowProps) {
  const { t } = useTranslation("maker");
  const hasChildren = node.children.length > 0;

  if (!node.line) return null;
  const { line } = node;

  const isCollapsed = collapsed[line.id] ?? false;
  const dropTargetNewParent =
    hasChildren && !isCollapsed ? line.child_template_id : null;
  const name = line.child_template_name ?? shortId(line.child_template_id);
  const targets = canManage ? moveTargets(node, lines) : [];

  return (
    <div className="space-y-1">
      <div
        className="flex flex-wrap items-center gap-x-2 gap-y-1 p-2 rounded-md hover:bg-surface-raised border border-transparent hover:border-border transition-colors text-sm"
        style={{ paddingLeft: `${depth * 16 + 8}px` }}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", line.id);
          e.dataTransfer.effectAllowed = "move";
          onDragStart(line.id);
        }}
        onDragOver={(e) => {
          if (dropTargetNewParent === null) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        }}
        onDrop={(e) => {
          if (dropTargetNewParent === null) return;
          e.preventDefault();
          onDropOnNode(line.id);
        }}
        data-testid={`maker-tree-node-${line.id}`}
      >
        <GripVertical
          size={14}
          className="text-on-muted cursor-grab active:cursor-grabbing"
        />
        {hasChildren ? (
          // Inline icon-only toggle: full <Button> chrome is too heavy for a
          // row and shifts its indentation.
          // eslint-disable-next-line no-restricted-syntax
          <button
            type="button"
            onClick={() => toggleCollapse(line.id)}
            className="p-0.5 text-on-muted hover:text-on"
            aria-label={isCollapsed ? t("tree.expand") : t("tree.collapse")}
          >
            {isCollapsed ? (
              <ChevronRight size={14} />
            ) : (
              <ChevronDown size={14} />
            )}
          </button>
        ) : (
          <span className="w-4" />
        )}
        <span className="font-medium text-sm text-on truncate">{name}</span>
        <span className="text-on-secondary">
          {formatQuantityLocalized(
            t,
            line.qty_taken ?? line.qty_per_batch,
            line.unit,
          )}
        </span>
        {line.unit_mismatch && (
          <span
            className="text-on-warning"
            title={t("composition.unitMismatch")}
            data-testid="maker-tree-unit-mismatch"
          >
            <AlertTriangle
              size={12}
              role="img"
              aria-label={t("composition.unitMismatch")}
            />
          </span>
        )}
        <YieldLossNote pct={line.yield_loss_pct} />
        {hasChildren && <MakeFreshToggle line={line} canManage={canManage} />}
        {targets.length > 0 ? (
          // Dragging is a mouse's; the menu does the same from the keyboard.
          <span className={hasChildren ? undefined : "ml-auto"}>
            <ActionMenu
              label={t("tree.moveLine", { name })}
              triggerClassName="h-6 w-6 p-1 touch:h-touch touch:w-touch"
              actions={targets.map((target) => ({
                id: target.templateId,
                label: t("tree.moveUnder", { name: target.name }),
                icon: <Move size={14} className="shrink-0" />,
                // A product's name can run to several lines.
                className:
                  "h-auto min-h-control py-2 max-md:h-auto md:h-auto md:min-h-10",
                onSelect: () => onMove(line.id, target.templateId),
              }))}
            />
          </span>
        ) : (
          <Move
            size={12}
            className={`${hasChildren ? "" : "ml-auto "}text-on-muted opacity-40`}
            aria-label={t("tree.dropHint")}
          />
        )}
      </div>
      {!isCollapsed &&
        node.children.map((child) => (
          <NodeRow
            key={child.line?.id ?? Math.random().toString()}
            node={child}
            depth={depth + 1}
            onDragStart={onDragStart}
            onDropOnNode={onDropOnNode}
            lines={lines}
            onMove={onMove}
            collapsed={collapsed}
            toggleCollapse={toggleCollapse}
            canManage={canManage}
          />
        ))}
    </div>
  );
}

/**
 * Recursive BoM tree editor. A line dropped onto another becomes a child of
 * that line's child template (``new_parent_template_id``). The backend detects
 * cycles.
 */
export function BomTreeEditor({ templateId, recipeId }: BomTreeEditorProps) {
  const { t } = useTranslation("maker");
  // The flag the tree toggles decides what a run takes off the shelf.
  const canManage = useCanManage("maker");
  const [draggedLineId, setDraggedLineId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const { data, isLoading, error } = useBomTree(templateId, recipeId);
  const moveMutation = useMoveBomLine(templateId);

  function handleDragStart(lineId: string) {
    setDraggedLineId(lineId);
  }

  function handleDropOnNode(targetLineId: string) {
    if (!data || draggedLineId === null) return;
    if (draggedLineId === targetLineId) {
      setDraggedLineId(null);
      return;
    }
    const targetNode = findNode(data.root.children, targetLineId);
    if (!targetNode?.line) {
      setDraggedLineId(null);
      return;
    }
    handleMove(draggedLineId, targetNode.line.child_template_id);
    setDraggedLineId(null);
  }

  function handleMove(lineId: string, newParentTemplateId: string) {
    moveMutation.mutate(
      { lineId, data: { new_parent_template_id: newParentTemplateId } },
      {
        onSuccess: () => {
          toast.success(t("tree.moved"));
        },
        onError: (err) => {
          toast.error(extractApiError(err, t("tree.moveError")));
        },
      },
    );
  }

  function toggleCollapse(lineId: string) {
    setCollapsed((prev) => ({ ...prev, [lineId]: !(prev[lineId] ?? false) }));
  }

  if (isLoading) {
    return (
      <Card className="p-6 text-center text-on-muted text-sm">
        {t("tree.loading")}
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="p-4 bg-red-50 border-red-100 text-red-700 text-sm">
        {extractApiError(error, t("tree.error"))}
      </Card>
    );
  }

  const totalLines = countLines(data?.root ?? null);

  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xs uppercase tracking-widest text-on-muted font-medium px-1">
          {t("tree.title")} ({totalLines})
        </h2>
        {/* With fewer than two rows there is nothing to drag onto. */}
        {totalLines > 1 && (
          <span className="text-xs text-on-muted" data-testid="maker-tree-hint">
            {t("tree.hint")}
          </span>
        )}
      </div>
      {totalLines === 0 ? (
        <div className="text-sm text-on-muted p-6 text-center">
          {canManage ? t("tree.empty") : t("tree.emptyReadOnly")}
        </div>
      ) : (
        <div className="space-y-1">
          {(data?.root.children ?? []).map((child) => (
            <NodeRow
              key={child.line?.id ?? Math.random().toString()}
              node={child}
              depth={0}
              onDragStart={handleDragStart}
              onDropOnNode={handleDropOnNode}
              lines={data?.root.children ?? []}
              onMove={handleMove}
              collapsed={collapsed}
              toggleCollapse={toggleCollapse}
              canManage={canManage}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

function flatten(nodes: BomTreeNode[]): BomTreeNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}

/**
 * The recipes a line can move into: those shown with lines of their own, not
 * the one it is in, nor one inside the line itself.
 */
function moveTargets(node: BomTreeNode, lines: BomTreeNode[]) {
  const skip = new Set([
    node.line?.parent_template_id,
    ...flatten([node]).map((n) => n.line?.child_template_id),
  ]);
  const targets = new Map<string, string>();
  for (const { line, children } of flatten(lines)) {
    if (!line || children.length === 0 || skip.has(line.child_template_id)) {
      continue;
    }
    targets.set(
      line.child_template_id,
      line.child_template_name ?? shortId(line.child_template_id),
    );
  }
  return [...targets].map(([templateId, name]) => ({ templateId, name }));
}

function findNode(children: BomTreeNode[], lineId: string): BomTreeNode | null {
  for (const child of children) {
    if (child.line?.id === lineId) return child;
    const found = findNode(child.children, lineId);
    if (found) return found;
  }
  return null;
}

function countLines(node: BomTreeNode | null): number {
  if (!node) return 0;
  return node.children.reduce(
    (acc, c) => acc + (c.line ? 1 : 0) + countLines(c),
    0,
  );
}
