import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LayoutGrid, RefreshCw } from "lucide-react";
import { Button } from "./ui/Button";
import { cn } from "@/lib/utils";

/**
 * Shown when the organization's module list cannot be read (in place of the
 * screen) or a listed module's code did not load (in place of the app). The
 * default install's list must not stand in: it would bring back disabled modules
 * and hide enabled ones.
 */
export default function ModulesUnavailable({
  onRetry,
  reason = "list",
}: {
  onRetry: () => Promise<void>;
  /** `chunks`: the list was read, but the code of a module on it did not load. */
  reason?: "list" | "chunks";
}) {
  const { t } = useTranslation("common");
  const [isRetrying, setIsRetrying] = useState(false);

  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center p-8 text-center bg-surface",
        reason === "chunks" ? "min-h-dvh" : "py-16",
      )}
    >
      <div className="w-16 h-16 bg-amber-100 text-on-warning dark:bg-amber-900/30 dark:text-amber-300 rounded-full flex items-center justify-center mb-4 md:mb-6">
        <LayoutGrid className="w-9 h-9" />
      </div>
      <h1 className="text-lg md:text-2xl font-semibold text-on mb-2">
        {t(
          reason === "chunks"
            ? "errors.modulesNotLoadedTitle"
            : "errors.modulesUnavailableTitle",
        )}
      </h1>
      <p className="text-on-secondary mb-5 md:mb-8 max-w-md">
        {t(
          reason === "chunks"
            ? "errors.modulesNotLoadedBody"
            : "errors.modulesUnavailableBody",
        )}
      </p>
      <Button
        onClick={async () => {
          setIsRetrying(true);
          try {
            await onRetry();
          } finally {
            setIsRetrying(false);
          }
        }}
        isLoading={isRetrying}
      >
        <RefreshCw size={18} className="mr-2" />
        {t("actions.retry")}
      </Button>
    </div>
  );
}
