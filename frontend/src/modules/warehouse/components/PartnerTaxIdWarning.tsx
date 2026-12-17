import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { PartnerRole } from "@/hooks/partnerRoles";
import type { WarehouseDocument } from "@/modules/warehouse/types";

interface PartnerTaxIdWarningProps {
  partnerId?: string | null;
  partnerName?: string | null;
  /** The role the screen knows the partner by; unknown falls back to partner. */
  role?: PartnerRole | null;
  /** The document is finished: "you can still confirm it" no longer applies. */
  done?: boolean;
}

interface DocumentPartnerTaxIdWarningProps {
  document: Pick<
    WarehouseDocument,
    "partner_id" | "partner_snapshot" | "partner_tax_id_warning" | "status"
  >;
  partners?: ReadonlyArray<{ id: string; name: string }>;
  role?: PartnerRole | null;
}

/** The statuses in which a document can still be confirmed and completed. */
const OPEN_STATUSES: ReadonlySet<string> = new Set([
  "DRAFT",
  "PENDING_APPROVAL",
  "CONFIRMED",
]);

/**
 * The country's default asks for a partner's tax ID, and the named partner
 * has none. Warehouse documents still confirm and complete: this says the
 * number is missing and offers the partner where it is filled in.
 */
function PartnerTaxIdWarning({
  partnerId,
  partnerName,
  role,
  done,
}: PartnerTaxIdWarningProps) {
  const { t } = useTranslation("warehouse");
  const name = partnerName?.trim();
  const message = name
    ? role === "supplier"
      ? done
        ? t("partnerTaxIdWarning.supplier.doneMessage", { name })
        : t("partnerTaxIdWarning.supplier.message", { name })
      : role === "customer"
        ? done
          ? t("partnerTaxIdWarning.customer.doneMessage", { name })
          : t("partnerTaxIdWarning.customer.message", { name })
        : done
          ? t("partnerTaxIdWarning.doneMessage", { name })
          : t("partnerTaxIdWarning.message", { name })
    : role === "supplier"
      ? done
        ? t("partnerTaxIdWarning.supplier.doneMessageNoName")
        : t("partnerTaxIdWarning.supplier.messageNoName")
      : role === "customer"
        ? done
          ? t("partnerTaxIdWarning.customer.doneMessageNoName")
          : t("partnerTaxIdWarning.customer.messageNoName")
        : done
          ? t("partnerTaxIdWarning.doneMessageNoName")
          : t("partnerTaxIdWarning.messageNoName");
  const openLabel =
    role === "supplier"
      ? t("partnerTaxIdWarning.supplier.open")
      : role === "customer"
        ? t("partnerTaxIdWarning.customer.open")
        : t("partnerTaxIdWarning.openPartner");
  return (
    <div
      role="status"
      className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-on-warning"
    >
      <p>{message}</p>
      {partnerId && (
        <Link
          to={`/partners?edit=${partnerId}`}
          className="font-medium underline"
        >
          {openLabel}
        </Link>
      )}
    </div>
  );
}

/** The warning for a document that carries the missing-number mark. */
export function DocumentPartnerTaxIdWarning({
  document,
  partners = [],
  role,
}: DocumentPartnerTaxIdWarningProps) {
  if (!document.partner_tax_id_warning) return null;
  const name =
    document.partner_snapshot?.name ??
    partners.find((partner) => partner.id === document.partner_id)?.name ??
    null;
  return (
    <PartnerTaxIdWarning
      partnerId={document.partner_id}
      partnerName={name}
      role={role}
      done={
        document.status !== undefined && !OPEN_STATUSES.has(document.status)
      }
    />
  );
}
