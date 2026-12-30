import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { MarkdownEditor } from "@/modules/shared/components/MarkdownEditor";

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
