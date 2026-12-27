import * as PopoverPrimitive from "@radix-ui/react-popover";
import { cn } from "@/lib/utils";

interface InlinePopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The panel's accessible name. */
  label: string;
  /** The control the panel hangs off, rendered as the Radix trigger. */
  trigger: React.ReactNode;
  children: React.ReactNode;
  align?: "start" | "center" | "end";
  className?: string;
}

/**
 * A small panel anchored to a control. The portal keeps it from being clipped
 * by an ancestor with `overflow-hidden`, and `z-[var(--z-popover)]` puts it
 * where the layer scale does (UI_GUIDELINES §4.1). Radix brings Escape,
 * outside-click, focus return to the trigger and its `aria-expanded`.
 */
export function InlinePopover({
  open,
  onOpenChange,
  label,
  trigger,
  children,
  align = "end",
  className,
}: InlinePopoverProps) {
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          aria-label={label}
          align={align}
          sideOffset={4}
          className={cn(
            "z-[var(--z-popover)] rounded-xl border border-border bg-surface-card shadow-xl p-2",
            "animate-in fade-in zoom-in-95 duration-150",
            className,
          )}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
