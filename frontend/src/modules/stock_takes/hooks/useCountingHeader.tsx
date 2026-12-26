import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle, MapPin, Plus, XCircle } from "lucide-react";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { PageActions } from "@/module-sdk";
import type { StockTake } from "@/modules/stock_takes/types/stock-takes";

interface Options {
  stockTake: Pick<StockTake, "name" | "location_name" | "status"> | undefined;
  /** The whole path of the place the count was started on. */
  countPath: string | undefined;
  canWrite: boolean;
  isCompleting: boolean;
  hasSaveErrors: boolean;
  hasLocationLevels: boolean;
  locationLevelFilter: string;
  onAddProduct: (open: boolean) => void;
  onOpenLevels: (open: boolean) => void;
  onCancel: () => void;
  onComplete: () => void;
}

/** The counting screen's title and what it offers beside it. */
export function useCountingHeader({
  stockTake,
  countPath,
  canWrite,
  isCompleting,
  hasSaveErrors,
  hasLocationLevels,
  locationLevelFilter,
  onAddProduct,
  onOpenLevels,
  onCancel,
  onComplete,
}: Options) {
  const { t } = useTranslation(["stock_takes"]);
  const { setHeader } = useModulePageHeader();

  useEffect(() => {
    if (!stockTake) {
      setHeader({
        title: t("stock_takes:title"),
        backTo: "/inventory/stock-takes",
      });
      return;
    }

    setHeader({
      title: stockTake.name,
      subtitle: stockTake.location_name ?? undefined,
      // The rows leave the counted place out, so a count whose name does not
      // say it says it here.
      subtitleOnPhone: !countPath || !stockTake.name.includes(countPath),
      backTo: "/inventory/stock-takes",
      // Both end the count, so only an account that may write is offered them.
      actions:
        stockTake.status === "in_progress" && canWrite ? (
          <PageActions
            size="content"
            actions={[
              {
                id: "add-product",
                label: t("stock_takes:addNewItem"),
                icon: <Plus size={18} aria-hidden="true" />,
                only: "phone",
                onSelect: () => onAddProduct(true),
              },
              ...(hasLocationLevels
                ? [
                    {
                      id: "location-level",
                      label: t("stock_takes:filters.locationLevel"),
                      icon: <MapPin size={18} aria-hidden="true" />,
                      badge: locationLevelFilter || undefined,
                      only: "phone" as const,
                      onSelect: () => onOpenLevels(true),
                    },
                  ]
                : []),
              {
                id: "cancel",
                label: t("stock_takes:actions.cancel"),
                icon: <XCircle size={18} aria-hidden="true" />,
                variant: "outline",
                destructive: true,
                className:
                  "min-h-11 px-4 py-2 md:min-h-0 border-red-200 text-red-600 hover:bg-red-50",
                testId: "stock-take-cancel-btn",
                onSelect: onCancel,
              },
              {
                id: "complete",
                label: isCompleting
                  ? t("stock_takes:actions.completing")
                  : t("stock_takes:actions.complete"),
                icon: <CheckCircle size={18} aria-hidden="true" />,
                role: "next",
                variant: "primary",
                className: "min-h-11 px-4 py-2 md:min-h-0",
                // Held back while finishing runs and while a saved count
                // is still on its way.
                disabled: isCompleting || hasSaveErrors,
                testId: "stock-take-complete-btn",
                onSelect: onComplete,
              },
            ]}
          />
        ) : undefined,
    });
  }, [
    stockTake,
    countPath,
    canWrite,
    setHeader,
    onCancel,
    onComplete,
    isCompleting,
    hasSaveErrors,
    hasLocationLevels,
    locationLevelFilter,
    onOpenLevels,
    onAddProduct,
    t,
  ]);
}
