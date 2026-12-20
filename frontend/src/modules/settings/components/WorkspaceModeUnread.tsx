import { useTranslation } from "react-i18next";

import { InlineQueryError } from "@/components/ui/QueryResult";

/**
 * Stands where the workspace mode is shown when it could not be read, so a
 * screen without the mode's names and grouping is not taken for the mode.
 */
export function WorkspaceModeUnread({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  const { t } = useTranslation("launcher");
  return (
    <InlineQueryError
      error={error}
      message={t("activeProfile.loadFailed")}
      onRetry={onRetry}
    />
  );
}
