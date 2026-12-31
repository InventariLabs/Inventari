import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  Sheet,
  SheetBody,
  Z_TIER_TO_VAR,
  type SheetZTier,
} from "@/components/ui/Sheet";
import { setSheetFocusReturn } from "@/components/ui/overlayStack";
import { cn } from "@/lib/utils";

/**
 * The "⋯" menu for actions on the record (delete, archive), beside the close
 * button, so the form footer stays one row (§4.3). Non-destructive actions come
 * first, then a separator, then destructive ones. Popover-based: it stays
 * interactive inside a hand-rolled `Sheet`, unlike a portal under a modal Radix
 * dialog.
 *
 * A window an action opens must be rendered by the caller beside the menu: the
 * popper's `transform` would contain its `position: fixed`, and closing the menu
 * would unmount it. Hence no children.
 */
export interface ActionMenuAction {
  /** Stable identity for React and for tests. */
  id: string;
  label: string;
  /** Why the action is disabled, shown under its label. */
  description?: string;
  icon?: React.ReactNode;
  /** A count after the label. */
  badge?: React.ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  /** Danger colour, and placed after the separator regardless of input order. */
  destructive?: boolean;
  /** Row classes, e.g. `sm:hidden` for an action with its own button from `sm`. */
  className?: string;
  testId?: string;
}

/**
 * "popover" for page content; a trigger inside a sheet must name that sheet's
 * tier, or the menu opens behind it.
 */
export type ActionMenuLayer = "popover" | SheetZTier;

const LAYER_TO_VAR: Record<ActionMenuLayer, string> = {
  popover: "var(--z-popover)",
  ...Z_TIER_TO_VAR,
};

export interface ActionMenuProps {
  actions: ActionMenuAction[];
  /** Accessible name of the trigger — say which record the menu acts on. */
  label: string;
  align?: "start" | "center" | "end";
  layer?: ActionMenuLayer;
  triggerClassName?: string;
  contentClassName?: string;
  /** `sheet` opens from the bottom with thumb-high rows (the page header's menu on a phone). */
  presentation?: "popover" | "sheet";
}

/** Non-destructive actions first, then the separator and the rest. */
function orderActions(actions: ActionMenuAction[]) {
  const ordered = [
    ...actions.filter((action) => !action.destructive),
    ...actions.filter((action) => action.destructive),
  ];
  const separatorBefore = ordered.some((action) => !action.destructive)
    ? ordered.find((action) => action.destructive)?.id
    : undefined;
  return { ordered, separatorBefore };
}

function MenuRows({
  actions,
  onClose,
  rowClassName,
}: {
  actions: ActionMenuAction[];
  onClose: () => void;
  rowClassName?: string;
}) {
  const { ordered, separatorBefore } = orderActions(actions);
  const id = React.useId();
  return ordered.map((action) => (
    <React.Fragment key={action.id}>
      {separatorBefore === action.id && (
        <div role="separator" className="my-1 h-px bg-border" />
      )}
      <div className="flex flex-col">
        <Button
          variant="ghost"
          disabled={action.disabled}
          data-testid={action.testId}
          aria-describedby={
            action.description ? `${id}-${action.id}` : undefined
          }
          onClick={() => {
            onClose();
            action.onSelect();
          }}
          className={cn(
            "w-full justify-start gap-2 text-left max-md:h-control-lg max-md:after:hidden",
            action.destructive
              ? "text-on-danger hover:text-on-danger hover:bg-red-100"
              : "text-on-secondary hover:text-on",
            rowClassName,
            action.className,
          )}
        >
          {action.icon}
          {action.label}
          {action.badge}
        </Button>
        {/* Outside the disabled button: `disabled:opacity-50` would
            wash the one sentence that explains the state. */}
        {action.description && (
          <p
            id={`${id}-${action.id}`}
            className="px-3 pb-0.5 text-xs text-on-muted"
          >
            {action.description}
          </p>
        )}
      </div>
    </React.Fragment>
  ));
}

/** The menu's trigger; what it opens is the caller's. */
const MenuTrigger = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
>(function MenuTrigger({ label, className, ...props }, ref) {
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      className={cn("text-on-muted hover:text-on", className)}
      {...props}
    >
      <MoreHorizontal size={18} />
    </Button>
  );
});

export function ActionMenu(props: ActionMenuProps) {
  return props.presentation === "sheet" ? (
    <SheetMenu {...props} />
  ) : (
    <PopoverMenu {...props} />
  );
}

function SheetMenu({ actions, label, triggerClassName }: ActionMenuProps) {
  const [open, setOpen] = React.useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <MenuTrigger
        label={label}
        className={triggerClassName}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      />
      <Sheet open={open} onClose={close} aria-label={label}>
        <div
          aria-hidden="true"
          className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-border"
        />
        <SheetBody className="flex flex-col p-2">
          <MenuRows
            actions={actions}
            onClose={close}
            rowClassName="h-auto max-md:h-auto min-h-control-lg gap-3 px-3 py-2 font-normal [&>svg]:shrink-0"
          />
        </SheetBody>
      </Sheet>
    </>
  );
}

function PopoverMenu({
  actions,
  label,
  align = "end",
  layer = "popover",
  triggerClassName,
  contentClassName,
}: ActionMenuProps) {
  const [open, setOpen] = React.useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  const trigger = React.useRef<HTMLButtonElement>(null);

  // Surfaces under the menu close on Escape from earlier `document` listeners;
  // stop propagation in the capture phase so only the menu closes.
  React.useEffect(() => {
    if (!open) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("keydown", handleEscape, true);
    return () => document.removeEventListener("keydown", handleEscape, true);
  }, [open]);

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <MenuTrigger ref={trigger} label={label} className={triggerClassName} />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          aria-label={label}
          align={align}
          sideOffset={4}
          style={{ zIndex: LAYER_TO_VAR[layer] }}
          // If an action's window has taken focus, do not return it to the
          // trigger, or the window is unreachable by keyboard; tell the window
          // where to restore focus, as the opening item is gone.
          onCloseAutoFocus={(event) => {
            const active = document.activeElement;
            if (active && active !== document.body) {
              event.preventDefault();
              const panel = active.closest<HTMLElement>('[role="dialog"]');
              // A sheet the menu itself sits in is not one it opened.
              if (
                panel &&
                trigger.current &&
                !panel.contains(trigger.current)
              ) {
                setSheetFocusReturn(panel, trigger.current);
              }
            }
          }}
          className={cn(
            "w-56 bg-surface-card rounded-xl border border-border shadow-xl p-1 flex flex-col gap-1",
            contentClassName,
          )}
        >
          <MenuRows actions={actions} onClose={close} />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
