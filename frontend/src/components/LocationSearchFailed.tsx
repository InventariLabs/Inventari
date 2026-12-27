import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { isForbiddenError } from "@/lib/errors";

/**
 * A location picker's failed search: a retry, never "no results". A 403 says so
 * instead, with no retry.
 */
export function LocationSearchFailed({
  error,
  onRetry,
}: {
  /** The rejected search's error. */
  error: unknown;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const forbidden = isForbiddenError(error);
  return (
    <span role="alert" className="inline-flex items-center gap-2">
      {forbidden ? t("common:access.denied") : t("common:messages.error")}
      {!forbidden && (
        <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
          {t("common:actions.retry")}
        </Button>
      )}
    </span>
  );
}
