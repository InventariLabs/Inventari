import { useTranslation } from "react-i18next";

import { Badge, Checkbox } from "@/module-sdk";

/** The urgent mark of an order, with what it does and what it never does. */
export function UrgentField({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation("sales");
  return (
    <div className="flex flex-col gap-1">
      <Checkbox
        label={t("urgent.label")}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <p className="m-0 text-sm text-on-muted">{t("urgent.hint")}</p>
    </div>
  );
}

export function UrgentBadge() {
  const { t } = useTranslation("sales");
  return <Badge variant="warning">{t("urgent.label")}</Badge>;
}
