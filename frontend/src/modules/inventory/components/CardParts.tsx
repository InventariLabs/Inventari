import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ChevronRight, FileText, X } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/Button";
import { SheetTitle } from "@/components/ui/Sheet";
import { cn } from "@/lib/utils";
import type { ItemQuickAction } from "@/modules/inventory/hooks/useItemQuickActions";

/** The actions that change the amount stand as two buttons under the facts. */
const STEPS = new Set(["consume", "bring_back", "add_one", "add_pack"]);

/** The grip a sheet shows, the name and the way out. */
export function CardHeader({
  title,
  titleId,
  docked,
  phone,
  onClose,
  children,
}: {
  title: string;
  titleId: string;
  docked: boolean;
  phone: boolean;
  onClose: () => void;
  /** What stands under the name. */
  children?: React.ReactNode;
}) {
  const { t } = useTranslation(["items", "common"]);
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <SheetTitle id={titleId} className="break-words">
          {title}
        </SheetTitle>
        {children}
      </div>
      {/* A phone's sheet closes by its backdrop; the button stays for a
          screen reader and a keyboard. */}
      <Button
        variant="ghost"
        size="iconSm"
        onClick={onClose}
        aria-label={t("common:a11y.close")}
        className={cn(
          "shrink-0",
          phone && !docked
            ? "sr-only focus-visible:not-sr-only"
            : "touch:-m-1.5 touch:min-h-touch touch:min-w-touch",
        )}
      >
        <X size={18} />
      </Button>
    </div>
  );
}

export function CardActions({
  actions,
  phone,
  detailsTo,
  detailsLabel,
}: {
  actions: ItemQuickAction[];
  phone: boolean;
  detailsTo: string;
  detailsLabel?: string;
}) {
  const { t } = useTranslation("items");
  const size = phone ? "lg" : "default";
  const steps = actions.filter((action) => STEPS.has(action.id));
  const rows = actions.filter(
    (action) => !STEPS.has(action.id) && !action.danger,
  );
  const dangers = actions.filter((action) => action.danger);
  const row = (action: ItemQuickAction) => (
    <Button
      key={action.id}
      variant={action.danger ? "ghostDanger" : "ghost"}
      size={size}
      className="w-full justify-start gap-3 px-2 font-normal"
      isLoading={action.isLoading}
      disabled={action.disabled}
      onClick={action.onClick}
    >
      <action.icon size={18} aria-hidden="true" />
      {action.label}
    </Button>
  );

  return (
    <>
      {steps.length > 0 && (
        // Two equal buttons; a pair too long for one line takes two.
        <div className="mt-4 flex flex-wrap gap-2">
          {steps.map((action) => (
            <Button
              key={action.id}
              variant={action.primary ? "primary" : "outline"}
              size={size}
              className="flex-1 basis-32 whitespace-nowrap"
              isLoading={action.isLoading}
              disabled={action.disabled}
              onClick={action.onClick}
            >
              <action.icon size={18} aria-hidden="true" />
              {action.label}
            </Button>
          ))}
        </div>
      )}

      <div className="-mx-2 mt-3">
        {rows.map(row)}
        <Link
          to={detailsTo}
          className={cn(
            buttonVariants({ variant: "ghost", size }),
            "w-full justify-start gap-3 px-2 font-normal",
          )}
        >
          <FileText size={18} aria-hidden="true" />
          {detailsLabel ?? t("detail.viewDetails")}
          <ChevronRight
            size={16}
            aria-hidden="true"
            className="ml-auto text-on-muted"
          />
        </Link>
        {dangers.length > 0 && (
          <div className="mt-2 border-t border-border pt-2">
            {dangers.map(row)}
          </div>
        )}
      </div>
    </>
  );
}
