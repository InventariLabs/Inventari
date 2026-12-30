import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

/**
 * The fields a disabled button still waits for. The button names this note with
 * `aria-describedby`, so it is also heard.
 */
export function MissingFieldsNote({
  id,
  fields,
  className,
}: {
  id: string;
  fields: readonly string[];
  className?: string;
}) {
  const { t } = useTranslation("common");
  if (fields.length === 0) return null;
  return (
    <p id={id} className={cn("text-xs text-on-secondary", className)}>
      {/* A field named by a question already ends the sentence. */}
      {t("form.fillIn", { fields: fields.join(", ") }).replace(
        /([.?!…])\.$/,
        "$1",
      )}
    </p>
  );
}
