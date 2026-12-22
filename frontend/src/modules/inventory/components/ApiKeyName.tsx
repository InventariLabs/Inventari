import { KeyRound } from "lucide-react";
import { useTranslation } from "react-i18next";

/** The API key behind a change, under the name of the person who owns it. */
export function ApiKeyName({ name }: { name: string }) {
  const { t } = useTranslation("common");
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-xs text-on-muted">
      <KeyRound size={11} className="shrink-0" aria-hidden="true" />
      <span className="sr-only">{t("common:settings.audit.actor.key")}</span>
      <span className="break-all">{name}</span>
    </span>
  );
}
