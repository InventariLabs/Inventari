import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  // Sentence case: uppercase is reserved for column headers and status pills
  // (`StatusBadge` adds it back).
  "inline-flex items-center rounded-lg px-2 py-0.5 text-[10px] font-medium transition-colors whitespace-nowrap",
  {
    variants: {
      variant: {
        // White 10px text needs 4.5:1; same fill pair as the primary Button.
        default:
          "bg-primary-700 text-white shadow-sm shadow-primary-100 dark:bg-primary-800",
        secondary: "bg-surface-raised text-on",
        outline: "text-on-secondary border border-border",
        // No `dark:` override: tint and `text-on-*` are theme-aware tokens. No
        // border: the deeper tint separates the badge from its card.
        danger: "bg-red-100 text-on-danger",
        success: "bg-success-100 text-on-success",
        warning: "bg-amber-100 text-on-warning",
        info: "bg-blue-100 text-on-info",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  // A span: badges sit inside paragraphs and table cells, where a div is invalid.
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
