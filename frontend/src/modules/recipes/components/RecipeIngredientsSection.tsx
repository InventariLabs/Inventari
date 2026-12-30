import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DndContext, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { resolveLang } from "@/i18n/languages";
import { DND_LABEL, useDndA11y, useDndSensors } from "@/lib/dndA11y";
import RecipeIngredientRow from "./RecipeIngredientRow";
import type { IngredientDraft } from "./RecipeIngredientRow";
import { RecipeSteps } from "./RecipeSteps";
import { lacksUnit } from "./importReviewUtils";
import { useIngredientStockUnits } from "@/modules/recipes/hooks/useIngredientStockUnits";
import { useUnitConversions } from "@/modules/recipes/hooks/useUnitConversions";
import type { SectionDraft } from "@/modules/recipes/hooks/useIngredientRows";
import type { EditorRow } from "@/modules/recipes/instructionSteps";

export type { IngredientDraft } from "./RecipeIngredientRow";

/** What the ingredient lines of the page can do. */
export interface IngredientActions {
  onUpdate: (
    key: number,
    field: keyof IngredientDraft,
    value: IngredientDraft[keyof IngredientDraft],
  ) => void;
  onRemove: (key: number) => void;
  onAdd: (section: number | null) => void;
  onMove: (key: number, over: number) => void;
  onAddSection: () => void;
  onRenameSection: (key: number, name: string) => void;
  onRemoveSection: (key: number) => void;
  onNameBlur: (ing: IngredientDraft) => void;
}

export interface StepActions {
  numbers: Map<number, number>;
  onEdit: (key: number, text: string) => void;
  onRemove: (key: number) => void;
  onAdd: (row: EditorRow) => void;
}

interface Props extends IngredientActions {
  /** Each group's ingredients beside its steps, in the order of the text. */
  rows: EditorRow[];
  /** The lines in the order they are saved: ungrouped first, then by group. */
  ingredients: IngredientDraft[];
  sections: SectionDraft[];
  errors: Record<string, string>;
  /** An imported recipe: a line with no unit is marked before any Save. */
  review?: boolean;
  steps: StepActions;
}

/** A group's name over its lines, with the way to take the heading away. */
function SectionHeader({
  section,
  onRename,
  onRemove,
}: {
  section: SectionDraft;
  onRename: (key: number, name: string) => void;
  onRemove: (key: number) => void;
}) {
  const { t } = useTranslation("recipes");
  // A group just added has no name yet; typing one is the next step.
  const nameRef = useRef<HTMLInputElement>(null);
  const [added] = useState(section.name === "");
  useEffect(() => {
    if (added) nameRef.current?.focus();
  }, [added]);
  const removeLabel = t("form.remove_ingredient_group", {
    group: section.name || t("form.ingredient_group_unnamed"),
  });
  return (
    <div className="flex items-center gap-2 pt-2">
      <Input
        ref={nameRef}
        line
        aria-label={t("form.ingredient_group_name")}
        value={section.name}
        maxLength={100}
        placeholder={t("form.ingredient_group_placeholder")}
        onChange={(e) => onRename(section.key, e.target.value)}
        wrapperClassName="min-w-0 flex-1"
        className="text-xs font-semibold uppercase tracking-wider text-on-primary"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={() => onRemove(section.key)}
        className="shrink-0 text-on-muted"
        aria-label={removeLabel}
        title={removeLabel}
      >
        <X size={16} />
      </Button>
    </div>
  );
}

type LineProps = Omit<Parameters<typeof RecipeIngredientRow>[0], "drag">;

/** One line, held by its grip to be dragged to another place in its group. */
function SortableLine(props: LineProps) {
  const { t } = useTranslation("recipes");
  const { ing } = props;
  const name = ing.name || t("form.ingredient_name");
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: ing._key, data: { [DND_LABEL]: name } });
  const label = t("form.move_ingredient", { name });
  return (
    <RecipeIngredientRow
      {...props}
      drag={{
        ref: setNodeRef,
        style: { transform: CSS.Translate.toString(transform), transition },
        handle: (
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            className="min-h-touch shrink-0 cursor-grab touch-none text-on-muted md:min-h-0"
            aria-label={label}
            title={label}
            {...attributes}
            {...listeners}
          >
            <GripVertical size={16} />
          </Button>
        ),
      }}
    />
  );
}

/** A group's lines, and the button that adds one at their end. */
function IngredientList({
  lines,
  group,
  onAdd,
  onMove,
}: {
  lines: LineProps[];
  group: string | undefined;
  onAdd: () => void;
  onMove: (key: number, over: number) => void;
}) {
  const { t } = useTranslation("recipes");
  const sensors = useDndSensors(6, true);
  const dndA11y = useDndA11y();
  const drop = ({ active, over }: DragEndEvent) => {
    if (over && over.id !== active.id) {
      onMove(Number(active.id), Number(over.id));
    }
  };
  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={dndA11y}
        onDragEnd={drop}
      >
        <SortableContext
          items={lines.map((line) => line.ing._key)}
          strategy={verticalListSortingStrategy}
        >
          {lines.map((line) => (
            <SortableLine key={line.ing._key} {...line} />
          ))}
        </SortableContext>
      </DndContext>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onAdd}
        className="my-1 gap-1"
        aria-label={group ? t("form.add_ingredient_to", { group }) : undefined}
      >
        <Plus size={16} />
        {t("form.add_ingredient")}
      </Button>
    </>
  );
}

export default function RecipeIngredientsSection({
  rows,
  ingredients,
  sections,
  errors,
  review,
  steps,
  onUpdate,
  onRemove,
  onAdd,
  onMove,
  onAddSection,
  onRenameSection,
  onRemoveSection,
  onNameBlur,
}: Props) {
  const { t, i18n } = useTranslation(["recipes", "common"]);
  const lang = resolveLang(i18n.language);
  // The conversion table, read once for the whole page: which household
  // measures each line may be written in, and what they amount to. A failed
  // read is said, with its own retry, or the page would look like a table that
  // holds none.
  const {
    data: conversions = [],
    isError: conversionsFailed,
    error: conversionsError,
    refetch: refetchConversions,
  } = useUnitConversions(lang);
  // Each linked ingredient's stock unit, so a row offers only the units the
  // maker can convert into it. One query for the whole page.
  const {
    stockUnits,
    isError: stockUnitsFailed,
    error: stockUnitsError,
    refetch: refetchStockUnits,
  } = useIngredientStockUnits(
    ingredients.map((ing) => ing.template_id ?? null),
  );

  const linesIn = (section: number | null) =>
    ingredients.flatMap((ing, idx) =>
      (ing._section ?? null) === section
        ? [
            {
              ing,
              idx,
              errors,
              onUpdate,
              onRemove,
              onNameBlur,
              stockUnit: ing.template_id
                ? stockUnits[ing.template_id]
                : undefined,
              conversions,
              sections,
              missing:
                review && lacksUnit({ ...ing, uom_id: ing.uom_id ?? null }),
            },
          ]
        : [],
    );

  return (
    <>
      {(stockUnitsFailed || conversionsFailed) && (
        <div className="px-3 py-2 md:px-5">
          <InlineQueryError
            error={stockUnitsFailed ? stockUnitsError : conversionsError}
            onRetry={stockUnitsFailed ? refetchStockUnits : refetchConversions}
          />
        </div>
      )}
      {/* A card per group on a phone, ruled rows of one card from `md`. */}
      <div className="space-y-3 md:space-y-0">
        {rows.map((row) => (
          <div
            key={row.chunk?.key ?? `group-${row.group}`}
            data-testid="editor-row"
            className="overflow-hidden rounded-xl border border-border bg-surface-card md:rounded-none md:border-0 md:border-b xl:grid xl:grid-cols-[27.5rem_minmax(0,1fr)]"
          >
            <div className="bg-surface-inset/40 px-1 py-1 md:px-3">
              {row.lists.map((key) => {
                const section = sections.find((s) => s.key === key);
                return (
                  <div key={key ?? "ungrouped"}>
                    {section && (
                      <SectionHeader
                        section={section}
                        onRename={onRenameSection}
                        onRemove={onRemoveSection}
                      />
                    )}
                    <IngredientList
                      lines={linesIn(key)}
                      group={section?.name}
                      onAdd={() => onAdd(key)}
                      onMove={onMove}
                    />
                  </div>
                );
              })}
            </div>
            <div className="min-w-0 px-3 py-4 md:px-5">
              <RecipeSteps
                blocks={
                  row.chunk?.blocks.filter((b) => b.kind !== "blank") ?? []
                }
                numbers={steps.numbers}
                onEdit={steps.onEdit}
                onRemove={steps.onRemove}
                onAdd={() => steps.onAdd(row)}
                group={sections.find((s) => s.key === row.group)?.name}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="px-1 py-3 md:px-5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onAddSection}
          className="gap-1"
        >
          <Plus size={16} />
          {t("form.add_ingredient_group")}
        </Button>
      </div>
    </>
  );
}
