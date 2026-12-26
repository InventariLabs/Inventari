import { useTranslation } from "react-i18next";
import {
  BreakableEmail,
  FieldRows,
  RecordFrame,
  StatStrip,
  type RecordField,
} from "@/module-sdk";
import {
  partnerAddress,
  websiteHref,
} from "@/modules/partners/components/PartnerDetails";
import { usePartnerTurnover } from "@/modules/partners/hooks/usePartnerTurnover";
import { formatDate } from "@/utils/formatters";
import type { Partner } from "@/types";

const LINK_CLASS =
  "inline-flex min-h-touch items-center text-on-primary hover:underline";

/** The partner's own data on a phone: its figures, then a row for each field. */
export function PartnerDataPhone({ partner }: { partner: Partner }) {
  const { t, i18n } = useTranslation("partners");
  const lang = i18n.language?.substring(0, 2) ?? "en";
  const turnover = usePartnerTurnover();
  const { email, phone, website } = partner;

  const fields: RecordField[] = [
    {
      key: "phone",
      label: t("fields.phone"),
      value: phone && (
        <a href={`tel:${phone}`} className={LINK_CLASS}>
          {phone}
        </a>
      ),
    },
    {
      key: "email",
      label: t("fields.email"),
      value: email && (
        <a href={`mailto:${email}`} className={LINK_CLASS}>
          <span className="min-w-0">
            <BreakableEmail email={email} />
          </span>
        </a>
      ),
    },
    {
      key: "contact",
      label: t("fields.contactPerson"),
      value: partner.contact_person,
    },
    {
      key: "address",
      label: t("fields.address"),
      value: partnerAddress(partner, lang),
    },
    {
      key: "website",
      label: t("fields.website"),
      value: website && (
        <a
          href={websiteHref(website)}
          target="_blank"
          rel="noopener noreferrer"
          className={LINK_CLASS}
        >
          {website}
        </a>
      ),
    },
    { key: "taxId", label: t("fields.taxId"), value: partner.tax_id },
    { key: "code", label: t("fields.code"), value: partner.code },
    {
      key: "notes",
      label: t("fields.notes"),
      value: partner.notes && (
        <span className="whitespace-pre-line">{partner.notes}</span>
      ),
    },
    {
      key: "lastActivity",
      label: t("stats.lastActivity"),
      value: partner.last_activity_at && formatDate(partner.last_activity_at),
    },
    {
      key: "created",
      label: t("detail.createdAt"),
      value: formatDate(partner.created_at),
    },
    {
      key: "updated",
      label: t("detail.updatedAt"),
      value: formatDate(partner.updated_at),
    },
  ];

  return (
    <>
      <StatStrip
        items={[
          {
            key: "documents",
            label: t("columns.documents"),
            value: partner.document_count ?? 0,
          },
          {
            key: "turnover",
            label: t("stats.totalDetail"),
            value: turnover(partner) ?? "—",
          },
        ]}
      />
      <RecordFrame data-testid="partner-fields">
        <FieldRows fields={fields} />
      </RecordFrame>
    </>
  );
}
