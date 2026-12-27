import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Info } from "lucide-react";
import { FIELD_LABEL_CLASS } from "@/module-sdk";

interface PartnersOffNoticeProps {
  /** The field's label, so the notice stands where the picker would. */
  label: string;
}

/**
 * What a customer field says while the Partners module is off. An empty picker would
 * read as "there are no customers", so the field names the module to switch on, in the
 * shape of the warehouse's partner field.
 */
export function PartnersOffNotice({ label }: PartnersOffNoticeProps) {
  const { t } = useTranslation("sales");
  return (
    <div className="space-y-1.5">
      <p className={FIELD_LABEL_CLASS}>{label}</p>
      <div
        className="flex items-start gap-2 rounded-lg border border-border bg-surface-inset p-3 text-xs text-on-secondary"
        role="note"
      >
        <Info
          size={16}
          className="mt-0.5 shrink-0 text-on-muted"
          aria-hidden="true"
        />
        <span>
          {t("new.enablePartnersNotice")}{" "}
          <Link
            to="/apps?module=partners"
            className="font-semibold text-primary-800 hover:underline dark:text-on-primary"
          >
            {t("new.enablePartnersLink")}
          </Link>
        </span>
      </div>
    </div>
  );
}
