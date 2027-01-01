import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { stoppedAtRefusedDate } from "./refusedDate";

const buttonVariants = cva(
  // `[&>svg]:mr-0`: an icon margin would add to the gap; zeroed for every Button.
  "inline-flex items-center justify-center font-medium transition-all duration-200 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background [&>svg]:mr-0",
  {
    variants: {
      variant: {
        // Filled variants need 4.5:1 against their white labels, which
        // primary-600, red-500 and success-500 miss. In dark mode product
        // profiles lighten primary-700 for text (useProfileTheme), so the fill
        // uses 800.
        default:
          "bg-primary-700 text-white hover:bg-primary-800 active:bg-primary-900 shadow-sm dark:bg-primary-800 dark:hover:bg-primary-900",
        primary:
          "bg-primary-700 text-white hover:bg-primary-800 active:bg-primary-900 shadow-sm dark:bg-primary-800 dark:hover:bg-primary-900",
        secondary:
          "bg-surface-raised text-on hover:bg-surface-inset active:bg-surface-inset",
        outline:
          "border border-border bg-surface-card hover:bg-surface-raised active:bg-surface-raised text-on-secondary",
        ghost:
          "bg-transparent hover:bg-surface-raised active:bg-surface-raised text-on-secondary",
        destructive:
          "bg-red-600 text-white hover:bg-red-700 active:bg-red-800 shadow-sm",
        danger:
          "bg-red-600 text-white hover:bg-red-700 active:bg-red-800 shadow-sm",
        // Destructive action in a row: coloured label, not a red button; visible
        // without hover on touch.
        ghostDanger:
          "bg-transparent text-on-danger hover:bg-red-100 active:bg-red-100",
        // 800, not 700: `.dark` brightens `success-700` for text, so it cannot
        // fill. Hover and active share 900, the ramp's end.
        success:
          "bg-success-800 text-white hover:bg-success-900 active:bg-success-900 shadow-sm",
        link: "text-on-primary underline-offset-4 hover:underline",
      },
      size: {
        // The named heights are the phone's (`src/index.css`); the `md:` step
        // is a mouse's density. `lg` needs none: its name is 40px with a mouse.
        default:
          "hit-y h-control px-4 text-sm gap-2 rounded-lg md:h-10 max-md:[&>svg]:size-4",
        sm: "hit-y h-control-sm px-3 text-xs gap-1.5 rounded-lg md:h-8 max-md:[&>svg]:size-3.5",
        md: "hit-y h-control px-4 text-sm gap-2 rounded-lg md:h-10 max-md:[&>svg]:size-4",
        lg: "hit-y h-control-lg px-6 text-sm md:touch:text-base gap-2.5 rounded-xl max-md:[&>svg]:size-4",
        // `gap-2` matters when a call site widens the icon button to show a
        // label. Height and width depend on the frame: see `compoundVariants`.
        icon: "p-2 gap-2 rounded-lg md:h-10 md:w-10",
        // No responsive modifiers: twMerge keeps `md:h-10` against a plain `h-8`,
        // so smaller sizes are variants, not overrides. `iconSm`: compact control
        // in a row or action bar.
        iconSm: "h-8 w-8 p-1.5 gap-1.5 rounded-lg",
        // `inline`: an icon inside content (swatch, star). Below the 44px floor,
        // so only beside a larger target or on a clickable surface.
        inline: "h-auto w-auto p-0 rounded-md",
        // `row`: full width, height from content; `h-auto` in className would
        // lose to `md:h-10`.
        row: "h-auto w-full justify-start text-left text-sm gap-3 px-3 py-3 rounded-lg",
        // `content`/`contentSm`: `default`/`sm` with content height, which
        // className cannot override above `md`.
        content: "h-auto px-4 text-sm gap-2 rounded-lg",
        contentSm: "h-auto px-3 text-xs gap-1.5 rounded-lg",
      },
    },
    compoundVariants: [
      {
        size: "icon",
        variant: [
          "default",
          "primary",
          "danger",
          "destructive",
          "outline",
          "secondary",
          "success",
        ],
        className: "hit-y h-control w-control max-md:[&>svg]:size-4",
      },
      // No frame to draw: the box is the target.
      {
        size: "icon",
        variant: ["ghost", "ghostDanger", "link"],
        className: "h-touch w-touch",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  isLoading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  /**
   * The button saves what the screen holds by its click, not through a form the
   * browser validates: it stops at a date field holding refused text.
   */
  saves?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = "default",
      size = "default",
      isLoading,
      leftIcon,
      rightIcon,
      children,
      disabled,
      saves,
      onClick,
      ...props
    },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        disabled={disabled || isLoading}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
        onClick={
          saves
            ? (event) => {
                // Also keeps a `noValidate` form from being submitted.
                if (stoppedAtRefusedDate()) event.preventDefault();
                else onClick?.(event);
              }
            : onClick
        }
      >
        {/* The spinner replaces the icon, never the label, which says what is
            taking time. */}
        {isLoading ? (
          <Loader2 className="h-4 w-4 animate-spin text-current" />
        ) : (
          leftIcon
        )}
        {children}
        {!isLoading && rightIcon}
      </button>
    );
  },
);

Button.displayName = "Button";

export { Button, buttonVariants };
export default Button;
