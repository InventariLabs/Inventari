import { useId, useRef, useState } from "react";
import { CircleHelp } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button } from "./Button";
import { FIELD_LABEL_CLASS, RequiredStar } from "./fieldLabel";

/**
 * A field whose label carries a "?" for the one sentence that explains it.
 *
 * For a field few people meet: the sentence would be noise under every field,
 * and a hover bubble never opens under a finger. The button opens it on a
 * click or a tap, and when the keyboard reaches it.
 */
export function HelpField({
  label,
  help,
  htmlFor,
  labelId,
  required,
  className,
  children,
}: {
  label: string;
  help: string;
  /** The control the label names; leave out for a group of controls. */
  htmlFor?: string;
  /** Given to the label, for a group to point at with `aria-labelledby`. */
  labelId?: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const { t } = useTranslation("common");
  const [open, setOpen] = useState(false);
  const helpId = useId();
  // A pointer focuses the button before it clicks it; opening on that focus
  // would let the click close the sentence again.
  const pointer = useRef(false);
  const Label = htmlFor ? "label" : "span";

  return (
    <div className={cn("w-full space-y-1.5", className)}>
      <div className="flex items-center gap-1">
        <Label htmlFor={htmlFor} id={labelId} className={FIELD_LABEL_CLASS}>
          {label}
          {required && <RequiredStar />}
        </Label>
        <Button
          type="button"
          variant="ghost"
          // A size with no padding: any would leave the icon no width.
          size="inline"
          // 44px under a finger, without making the label row any taller.
          className="-my-3.5 h-touch w-touch shrink-0 justify-center rounded-full text-on-secondary md:-my-1 md:h-6 md:w-6"
          aria-label={t("a11y.whatIs", { field: label })}
          aria-expanded={open}
          aria-controls={open ? helpId : undefined}
          aria-describedby={open ? helpId : undefined}
          onPointerDown={() => {
            pointer.current = true;
          }}
          onFocus={() => {
            if (!pointer.current) setOpen(true);
          }}
          onClick={() => {
            pointer.current = false;
            setOpen((was) => !was);
          }}
          onBlur={() => {
            pointer.current = false;
            setOpen(false);
          }}
        >
          <CircleHelp size={16} aria-hidden="true" />
        </Button>
      </div>
      {children}
      {open && (
        <p
          id={helpId}
          className="rounded-lg bg-primary-50 px-3 py-2 text-xs text-on dark:bg-primary-900/30"
        >
          {help}
        </p>
      )}
    </div>
  );
}
