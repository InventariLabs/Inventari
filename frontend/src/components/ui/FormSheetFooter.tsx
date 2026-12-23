import { useId } from "react";

import { Button, type ButtonProps } from "@/components/ui/Button";
import { MissingFieldsNote } from "@/components/ui/MissingFieldsNote";
import { SheetActions, SheetFooter } from "@/components/ui/Sheet";

/**
 * The action row of a form rendered inside a sheet or modal: an optional
 * line-count hint, a cancel button and a submit button with a pending state.
 *
 * One row is the whole footer (§4.3). Actions that belong to the record rather
 * than to this edit — delete, archive — go to the `ActionMenu` in the header;
 * they are not a second row here.
 *
 * Labels arrive via props so the component stays generic — consumers
 * translate them at the call site. Layout is owned by SheetFooter /
 * SheetActions per UI_GUIDELINES §4.3; this component only adds the
 * line-count hint (one copy, shared by the purchase_orders and warehouse
 * modules).
 *
 * While pending, the submit Button renders its spinner in place of the
 * label — that is the Button's isLoading contract, so no pending-label
 * prop is needed.
 */
export interface FormSheetFooterProps {
  isPending: boolean;
  /** Line count shown as the left-aligned hint; 0 hides the hint. */
  lineCount: number;
  /** Label of the line-count hint; ignored when lineCount is 0. */
  lineCountText?: string;
  cancelText: string;
  /** Label of the submit button. */
  submitText: string;
  /** The submit button's look; `danger` for a step that cannot be taken back. */
  submitVariant?: ButtonProps["variant"];
  /** Blocks submission while the form is incomplete. */
  submitDisabled?: boolean;
  /** Labels of the required fields still empty, said above the buttons. */
  missing?: readonly string[];
  onCancel: () => void;
  onSubmit: (event: React.FormEvent) => void;
}

export function FormSheetFooter({
  isPending,
  lineCount,
  lineCountText,
  cancelText,
  submitText,
  submitVariant,
  submitDisabled = false,
  missing = [],
  onCancel,
  onSubmit,
}: FormSheetFooterProps) {
  const missingId = useId();
  return (
    <SheetFooter>
      <MissingFieldsNote id={missingId} fields={missing} className="mb-2" />
      <SheetActions>
        {lineCount > 0 && (
          <span className="text-xs text-on-secondary mr-auto hidden sm:inline">
            {lineCountText}
          </span>
        )}
        <Button type="button" variant="outline" onClick={onCancel}>
          {cancelText}
        </Button>
        <Button
          type="button"
          variant={submitVariant}
          isLoading={isPending}
          disabled={submitDisabled}
          aria-describedby={missing.length > 0 ? missingId : undefined}
          onClick={(e) => onSubmit(e as React.FormEvent)}
        >
          {submitText}
        </Button>
      </SheetActions>
    </SheetFooter>
  );
}
