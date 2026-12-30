import { Suspense, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import {
  HeaderMenuContext,
  PageActions,
  type PageAction,
} from "@/components/ui/PageActions";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import LoadingSpinner from "@/components/LoadingSpinner";
import ErrorBoundary from "@/components/ErrorBoundary";
import { useModules } from "@/contexts/ModulesContext";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { makeTDynamic } from "@/lib/i18nHelpers";

/**
 * What background modules offer in single-module view, ahead of the page's own
 * rows in its three-dots menu; a page without actions gets the menu for them.
 */
export function FocusBackgroundFeatures({
  moduleName,
  children,
}: {
  moduleName: string;
  /** The page's own header actions. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const translate = makeTDynamic(t);
  const { enabledModules } = useModules();
  const features = moduleRegistry.getBackgroundFeatures(
    moduleName,
    enabledModules,
  );
  const [open, setOpen] = useState<string | null>(null);
  const active = features.find(
    (feature) => `${feature.provider}:${feature.feature}` === open,
  );
  const Panel = active?.component;
  const offered: PageAction[] = features.map((feature) => {
    const id = `${feature.provider}:${feature.feature}`;
    return {
      id,
      label: translate(feature.labelKey),
      onSelect: () => setOpen(id),
    };
  });
  return (
    <HeaderMenuContext.Provider value={offered}>
      {offered.length > 0 && (
        <div className="flex items-center gap-1 max-md:group-has-[[data-page-actions=row]]/header:hidden">
          {offered.map((feature) => (
            <Button
              key={feature.id}
              variant="ghost"
              size="sm"
              onClick={feature.onSelect}
            >
              {feature.label}
            </Button>
          ))}
        </div>
      )}
      {children ?? <PageActions actions={[]} />}
      <Sheet
        open={Boolean(active)}
        onClose={() => setOpen(null)}
        maxWidth="3xl"
        aria-label={active ? translate(active.labelKey) : undefined}
      >
        {active && Panel && (
          <>
            <SheetHeader
              title={translate(active.labelKey)}
              onClose={() => setOpen(null)}
            />
            <SheetBody className="p-5">
              <ErrorBoundary variant="mini">
                <Suspense fallback={<LoadingSpinner />}>
                  <Panel />
                </Suspense>
              </ErrorBoundary>
            </SheetBody>
          </>
        )}
      </Sheet>
    </HeaderMenuContext.Provider>
  );
}
