import { useRouteError, isRouteErrorResponse } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { logger } from "@/utils/logger";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { AlertTriangle } from "lucide-react";
import ErrorDetails from "@/components/ErrorDetails";
import { isStaleChunkError } from "@/lib/staleChunk";
import { Button, buttonVariants } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

/**
 * The screen named by the route tree's `errorElement`, with the wording the
 * error boundary uses.
 *
 * `errorElement` works only under a data router, which `App.tsx` mounts. Under
 * a declarative `<BrowserRouter>` a render error in a route would go to the
 * boundary in `main.tsx` instead.
 */
export default function ErrorPage() {
  const { t } = useTranslation("common");
  const error = useRouteError();
  // A chunk gone after a deploy means the app is out of date, not broken: it
  // gets a sentence and a reload, not a bug report.
  const stale = isStaleChunkError(error);
  if (!stale) logger.error(error);
  const heading = t(
    stale ? "errors.newVersionTitle" : "errors.somethingWentWrong",
  );
  useDocumentTitle(heading);

  return (
    <div
      data-testid="app-error"
      className="flex flex-col items-center justify-center min-h-dvh bg-surface p-4 text-center"
    >
      <div className="bg-surface-card p-8 rounded-3xl shadow-md max-w-md w-full flex flex-col items-center">
        <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mb-4 md:mb-6">
          <AlertTriangle size={32} />
        </div>
        <h1 className="text-lg md:text-2xl font-semibold text-on mb-2">
          {heading}
        </h1>
        <p className="text-on-secondary mb-4 md:mb-6">
          {stale
            ? t("errors.newVersionBody")
            : isRouteErrorResponse(error)
              ? `${error.status} ${error.statusText}`
              : t("errors.unexpectedError")}
        </p>
        <div className="flex flex-col gap-3 w-full">
          <Button
            size="lg"
            className="w-full"
            onClick={() => window.location.reload()}
          >
            {t("errors.reloadPage")}
          </Button>
          {/* A real navigation, not the router's link: this is also the error
              element of the public tree, where a client-side push to "/" lands
              on that tree's own 404. */}
          <a
            href="/"
            className={cn(
              buttonVariants({ variant: "outline", size: "lg" }),
              "w-full",
            )}
          >
            {t("errors.goHome")}
          </a>
        </div>
      </div>
      {!stale && <ErrorDetails error={error} />}
    </div>
  );
}
