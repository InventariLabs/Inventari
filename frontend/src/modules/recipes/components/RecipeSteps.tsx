import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { useGrowWithText, useFocusOnMount } from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Textarea";
import type { StepBlock } from "@/modules/recipes/instructionSteps";
import { MarkdownEditor } from "@/modules/shared/components/MarkdownEditor";

interface StepsProps {
  blocks: StepBlock[];
  /** Each numbered step's number as it will be written. */
  numbers: Map<number, number>;
  onEdit: (key: number, text: string) => void;
  onRemove: (key: number) => void;
  onAdd: () => void;
  /** Names the group, where several "add" buttons stand on the page. */
  group?: string;
}

/** One step: its number, the words on a line to write on, and the bin. */
function Step({
  block,
  number,
  onEdit,
  onRemove,
}: {
  block: StepBlock;
  number?: number;
  onEdit: (key: number, text: string) => void;
  onRemove: (key: number) => void;
}) {
  const { t } = useTranslation("recipes");
  const field = useRef<HTMLTextAreaElement>(null);
  useGrowWithText(field, block.text);
  // A step just added is the one to be written.
  useFocusOnMount(field, block.added && !block.text);
  const heading = block.kind === "heading";
  const label =
    number !== undefined
      ? t("form.step_n", { number })
      : t(heading ? "form.step_heading" : "form.step_text");
  const removeLabel =
    number !== undefined
      ? t("form.remove_step", { number })
      : t("form.remove_text", { text: block.text.slice(0, 40) });
  return (
    <div className="flex items-start gap-3" data-testid="recipe-step">
      <span className="flex h-control w-7 shrink-0 items-center justify-center md:h-8">
        {(number !== undefined || block.kind === "bullet") && (
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-50 text-sm font-semibold text-on-primary">
            {number ?? "•"}
          </span>
        )}
      </span>
      <Textarea
        ref={field}
        line
        rows={1}
        aria-label={label}
        value={block.text}
        placeholder={t("form.step_placeholder")}
        onChange={(e) => onEdit(block.key, e.target.value)}
        wrapperClassName="min-w-0 flex-1"
        className={heading ? "text-base font-semibold" : "text-base"}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={() => onRemove(block.key)}
        className="shrink-0 text-on-muted hover:text-on-danger"
        aria-label={removeLabel}
        title={removeLabel}
      >
        <Trash2 size={16} />
      </Button>
    </div>
  );
}

/** The steps beside a group's ingredients. */
export function RecipeSteps({
  blocks,
  numbers,
  onEdit,
  onRemove,
  onAdd,
  group,
}: StepsProps) {
  const { t } = useTranslation("recipes");
  return (
    <div className="space-y-2">
      {blocks.map((block) => (
        <Step
          key={block.key}
          block={block}
          number={numbers.get(block.key)}
          onEdit={onEdit}
          onRemove={onRemove}
        />
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onAdd}
        className="gap-1"
        aria-label={group ? t("form.add_step_to", { group }) : undefined}
      >
        <Plus size={16} />
        {t("form.add_step")}
      </Button>
    </div>
  );
}

/**
 * The instructions as the one text they are stored as, with formatting and a
 * preview. Shut until asked for, so the page reads as the recipe.
 */
export function InstructionsAsText({
  value,
  onChange,
  grouped,
}: {
  value: string;
  onChange: (value: string) => void;
  /** The recipe has ingredient groups, which a heading can be named after. */
  grouped: boolean;
}) {
  const { t } = useTranslation("recipes");
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="gap-1"
      >
        <Chevron size={16} />
        {t("form.instructions_as_text")}
      </Button>
      {open && (
        <MarkdownEditor
          value={value}
          onChange={onChange}
          label={t("form.instructions")}
          placeholder={t("form.instructions_placeholder")}
          helper={[
            t("form.instructions_helper"),
            ...(grouped ? [t("form.instructions_group_hint")] : []),
          ].join(" ")}
        />
      )}
    </div>
  );
}
