import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const cardVariants = cva("rounded-xl p-6 transition-all duration-200", {
  variants: {
    variant: {
      default: "bg-surface-card border border-border",
      elevated: "bg-surface-card shadow-md",
      ghost: "bg-surface border border-border",
    },
  },
  defaultVariants: {
    variant: "default",
  },
});

interface CardProps
  extends
    React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof cardVariants> {
  /**
   * Raises the shadow on hover only. No `cursor-pointer`: the element that acts
   * has it (the clickable-card pattern, UI_GUIDELINES §2.3a).
   */
  hoverable?: boolean;
}

const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ className, variant, hoverable, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        cardVariants({ variant }),
        hoverable && "hover:shadow-lg",
        className,
      )}
      {...props}
    />
  ),
);
Card.displayName = "Card";

const CardHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-1.5 pb-4", className)} {...props} />
);
CardHeader.displayName = "CardHeader";

interface CardTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  /**
   * The shell owns `h1`, so card titles default to `h2`; `h3` only inside a
   * section with its own `h2`, `h1` only where the shell draws no title: a
   * page without an account, or a screen that names itself.
   */
  as?: "h1" | "h2" | "h3" | "h4";
}

const CardTitle = ({ className, as: Tag = "h2", ...props }: CardTitleProps) => (
  <Tag
    className={cn(
      // Balance avoids single-word orphans in long PL/DE titles.
      "text-lg font-semibold text-on leading-tight text-balance max-md:text-sm",
      className,
    )}
    {...props}
  />
);
CardTitle.displayName = "CardTitle";

const CardDescription = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) => (
  <p
    className={cn(
      "text-sm text-on-secondary font-medium text-pretty",
      className,
    )}
    {...props}
  />
);
CardDescription.displayName = "CardDescription";

const CardContent = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("pt-0", className)} {...props} />
);
CardContent.displayName = "CardContent";

const CardFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex items-center pt-3 mt-3", className)} {...props} />
);
CardFooter.displayName = "CardFooter";

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardDescription,
  CardContent,
  cardVariants,
};
