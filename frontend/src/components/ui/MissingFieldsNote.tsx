import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

/**
 * Why a form's button is off: the fields it still waits for, by their labels.
 * The button names this note with `aria-describedby`, so it is heard as well as
 * seen. Renders nothing once the form is complete.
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
      {t("form.fillIn", { fields: fields.join(", ") })}
    </p>
  );
}
