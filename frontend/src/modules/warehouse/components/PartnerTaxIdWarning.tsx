import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { WarehouseDocument } from "@/modules/warehouse/types";

interface PartnerTaxIdWarningProps {
  partnerId?: string | null;
  partnerName?: string | null;
}

interface DocumentPartnerTaxIdWarningProps {
  document: Pick<
    WarehouseDocument,
    "partner_id" | "partner_snapshot" | "partner_tax_id_warning"
  >;
  partners?: ReadonlyArray<{ id: string; name: string }>;
}

/**
 * The country's default asks for a partner's tax ID, and the named partner
 * has none. Warehouse documents still confirm and complete: this says the
 * number is missing and offers the partner where it is filled in.
 */
export function PartnerTaxIdWarning({
  partnerId,
  partnerName,
}: PartnerTaxIdWarningProps) {
  const { t } = useTranslation("warehouse");
  const name = partnerName?.trim();
  return (
    <div
      role="status"
      className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-on-warning dark:border-amber-800/60 dark:bg-amber-500/10"
    >
      <p>
        {name
          ? t("partnerTaxIdWarning.message", { name })
          : t("partnerTaxIdWarning.messageNoName")}
      </p>
      {partnerId && (
        <Link
          to={`/partners?edit=${partnerId}`}
          className="font-medium underline"
        >
          {t("partnerTaxIdWarning.openPartner")}
        </Link>
      )}
    </div>
  );
}

/** The warning for a document that carries the missing-number mark. */
export function DocumentPartnerTaxIdWarning({
  document,
  partners = [],
}: DocumentPartnerTaxIdWarningProps) {
  if (!document.partner_tax_id_warning) return null;
  const name =
    document.partner_snapshot?.name ??
    partners.find((partner) => partner.id === document.partner_id)?.name ??
    null;
  return (
    <PartnerTaxIdWarning partnerId={document.partner_id} partnerName={name} />
  );
}
