import { useId, useRef } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { hasAlertDialogOpen, hasListboxOpen } from "@/module-sdk";
import {
  IngredientDetails,
  type IngredientDetailsProps,
} from "./IngredientDetailsSheet";

const WIDTH = 416;
/** The column's own padding, past the line's end. */
const OFFSET = 20;
const ARROW = 8;
const EDGE = 8;

/** Whether a press or the focus landed in what the panel itself has opened. */
function belongsToPanel(target: EventTarget | null): boolean {
  return (
    hasAlertDialogOpen() ||
    (target instanceof Element &&
      target.closest("[data-line-item-dropdown]") !== null)
  );
}

/**
 * The details beside the line they belong to: past the ingredient column, over
 * the steps only, so the list stays readable and pressable.
 */
export function IngredientDetailsPopover({
  anchor,
  ...props
}: IngredientDetailsProps & { anchor: HTMLElement }) {
  const titleId = useId();
  // A press elsewhere keeps the focus it took; Escape and the cross give it
  // back to the line.
  const leftByPointer = useRef(false);
  // Narrowed to the room on that side, or it would flip over the list.
  const room =
    window.innerWidth -
    anchor.getBoundingClientRect().right -
    OFFSET -
    ARROW -
    EDGE;

  return (
    <PopoverPrimitive.Root
      open
      onOpenChange={(open) => !open && props.onClose()}
    >
      <PopoverPrimitive.Anchor virtualRef={{ current: anchor }} />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          aria-labelledby={titleId}
          side="right"
          align="start"
          sideOffset={OFFSET}
          collisionPadding={EDGE}
          sticky="always"
          style={{ width: Math.min(WIDTH, room) }}
          className="z-[var(--z-popover)] flex max-h-[var(--radix-popover-content-available-height)] flex-col rounded-2xl border border-border bg-surface-card shadow-xl animate-in fade-in duration-150"
          onInteractOutside={(event) => {
            const { target } = event.detail.originalEvent;
            // The line's own press closes the panel itself.
            if (belongsToPanel(target) || anchor.contains(target as Node)) {
              event.preventDefault();
            } else {
              leftByPointer.current = true;
            }
          }}
          onEscapeKeyDown={(event) => {
            // The product search closes its list first.
            if (hasListboxOpen()) event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!leftByPointer.current) anchor.focus();
          }}
        >
          <IngredientDetails {...props} titleId={titleId} />
          <PopoverPrimitive.Arrow
            width={16}
            height={ARROW}
            // The panel's hairline, drawn along the two sides of the tip.
            className="fill-surface-card [filter:drop-shadow(0_1px_0_rgb(var(--border-default)))]"
          />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
