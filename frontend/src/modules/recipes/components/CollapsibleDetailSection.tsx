import { ChevronDown, ChevronUp } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { FoldRow, useRecordOnPhone } from "@/module-sdk";

interface CollapsibleDetailSectionProps {
  title: string;
  /** What the folded part holds, in a few words. */
  hint?: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  className?: string;
}

/**
 * A titled section on the recipe detail that folds away. On a phone it is a row
 * of the frame the page puts the sections in.
 */
export function CollapsibleDetailSection({
  title,
  hint,
  open,
  onToggle,
  children,
  className,
}: CollapsibleDetailSectionProps) {
  const isPhone = useRecordOnPhone();
  if (isPhone) {
    return (
      <FoldRow title={title} hint={hint} open={open} onOpenChange={onToggle}>
        {open && children}
      </FoldRow>
    );
  }
  return (
    <Card className={cn("p-0 shadow-sm overflow-hidden", className)}>
      <Button
        size="content"
        variant="ghost"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full justify-between px-5 py-3 text-sm font-semibold text-on-secondary rounded-none focus-visible:ring-inset"
      >
        <span>{title}</span>
        <span className="flex min-w-0 items-center gap-3">
          {hint && (
            <span className="truncate text-xs font-normal text-on-muted">
              {hint}
            </span>
          )}
          {open ? (
            <ChevronUp size={16} aria-hidden="true" className="text-on-muted" />
          ) : (
            <ChevronDown
              size={16}
              aria-hidden="true"
              className="text-on-muted"
            />
          )}
        </span>
      </Button>
      {open && <div className="px-5 pb-4">{children}</div>}
    </Card>
  );
}
