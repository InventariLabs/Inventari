import { useTranslation } from "react-i18next";
import {
  CalendarDays,
  Globe,
  Mail,
  MapPin,
  Phone,
  StickyNote,
  type LucideIcon,
} from "lucide-react";
import { countryLabel } from "@/lib/countries";
import { cn } from "@/lib/utils";
import { formatDate } from "@/utils/formatters";
import { BreakableEmail } from "@/module-sdk";
import { usePartnerTurnover } from "@/modules/partners/hooks/usePartnerTurnover";
import type { Partner, PartnerType } from "@/types";

/**
 * What the partner's quick-view sheet and the partner page both show: the
 * badges beside the name, the partner's own fields and the three numbers
 * the list row carries.
 */

/** Each partner type's badge colour and the catalogue key naming it. */
const TYPES: Record<PartnerType, { badge: string; label: string }> = {
  SUPPLIER: {
    badge: "bg-primary-50 text-primary-700",
    label: "types.SUPPLIER",
  },
  CUSTOMER: { badge: "bg-accent-50 text-accent-700", label: "types.CUSTOMER" },
  BOTH: { badge: "bg-primary-50 text-primary-700", label: "types.BOTH" },
  SERVICE_PROVIDER: {
    badge: "bg-amber-50 text-amber-700",
    label: "types.SERVICE_PROVIDER",
  },
  MANUFACTURER: {
    badge: "bg-surface-raised text-on-secondary",
    label: "types.MANUFACTURER",
  },
  EMPLOYEE: { badge: "bg-accent-50 text-accent-700", label: "types.EMPLOYEE" },
};

/** The partner's type, and whether it is a consumer or switched off. */
export function PartnerBadges({ partner }: { partner: Partner }) {
  const { t } = useTranslation("partners");
  const type = TYPES[partner.type as PartnerType];
  return (
    <span className="inline-flex items-center gap-2 flex-wrap">
      <span
        className={cn(
          "text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap",
          type.badge,
        )}
      >
        {t(type.label)}
      </span>
      {partner.is_consumer && (
        <span className="text-xs px-2 py-0.5 rounded-full bg-surface-raised text-on-secondary whitespace-nowrap">
          {t("fields.isConsumer")}
        </span>
      )}
      {!partner.is_active && (
        <span className="text-xs px-2 py-0.5 rounded-full bg-surface-raised text-on-secondary whitespace-nowrap">
          {t("status.inactive")}
        </span>
      )}
    </span>
  );
}

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  if (children == null || children === "") return null;
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 border-b border-border last:border-0">
      <span className="text-xs font-medium uppercase tracking-wide text-on-muted shrink-0">
        {label}
      </span>
      {/* The value is a flex item, so `min-w-0` lets it shrink below its
          longest word. `overflow-wrap:anywhere` lowers the min-content width
          the text hands the row; `break-words` alone leaves it at the longest
          word, which pushes a long e-mail or address past the sheet's edge. */}
      <span className="text-sm text-on text-right min-w-0 [overflow-wrap:anywhere]">
        {children}
      </span>
    </div>
  );
}

const LINK_CLASS = "text-on-primary hover:underline";
const ICON_PAIR_CLASS = "inline-flex items-start gap-1";

/**
 * An icon and its value, the two items of an `ICON_PAIR_CLASS` box. A flex
 * pair, because in running text a first word wider than the space beside the
 * icon moves to the next line and leaves the icon alone above it.
 */
function IconPair({
  icon: Icon,
  textClassName,
  children,
}: {
  icon: LucideIcon;
  textClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <Icon size={13} className="mt-0.5 shrink-0" />
      <span className={cn("min-w-0 text-left", textClassName)}>{children}</span>
    </>
  );
}

/** The partner's address on one line, or null when none is kept. */
export function partnerAddress(partner: Partner, lang: string): string | null {
  const { address } = partner;
  if (!address) return null;
  const parts = [
    address.street,
    address.postal_code,
    address.city,
    address.country ? countryLabel(address.country, lang) : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

/** A website typed without its scheme still opens. */
export function websiteHref(website: string): string {
  return website.startsWith("http") ? website : `https://${website}`;
}

/** The partner's own fields, one row each; an empty field has no row. */
export function PartnerDetailRows({ partner }: { partner: Partner }) {
  const { t, i18n } = useTranslation("partners");
  const lang = i18n.language?.substring(0, 2) ?? "en";
  const { code, tax_id, email, phone, website, contact_person } = partner;
  const { notes, created_at, updated_at } = partner;

  const addressText = partnerAddress(partner, lang);

  return (
    <div className="divide-y divide-border">
      {code && <DetailRow label={t("fields.code")}>{code}</DetailRow>}
      {tax_id && <DetailRow label={t("fields.taxId")}>{tax_id}</DetailRow>}
      {email && (
        <DetailRow label={t("fields.email")}>
          <a
            href={`mailto:${email}`}
            className={cn(ICON_PAIR_CLASS, LINK_CLASS)}
          >
            <IconPair icon={Mail}>
              <BreakableEmail email={email} />
            </IconPair>
          </a>
        </DetailRow>
      )}
      {phone && (
        <DetailRow label={t("fields.phone")}>
          <a href={`tel:${phone}`} className={cn(ICON_PAIR_CLASS, LINK_CLASS)}>
            <IconPair icon={Phone}>{phone}</IconPair>
          </a>
        </DetailRow>
      )}
      {website && (
        <DetailRow label={t("fields.website")}>
          <a
            href={websiteHref(website)}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(ICON_PAIR_CLASS, LINK_CLASS)}
          >
            <IconPair icon={Globe}>{website}</IconPair>
          </a>
        </DetailRow>
      )}
      {contact_person && (
        <DetailRow label={t("fields.contactPerson")}>
          {contact_person}
        </DetailRow>
      )}
      {addressText && (
        <DetailRow label={t("fields.address")}>
          <span className={ICON_PAIR_CLASS}>
            <IconPair icon={MapPin}>{addressText}</IconPair>
          </span>
        </DetailRow>
      )}
      {notes && (
        <DetailRow label={t("fields.notes")}>
          <span className={ICON_PAIR_CLASS}>
            <IconPair icon={StickyNote} textClassName="whitespace-pre-line">
              {notes}
            </IconPair>
          </span>
        </DetailRow>
      )}
      <DetailRow label={t("detail.createdAt")}>
        <span className="inline-flex items-center gap-1">
          <CalendarDays size={13} /> {formatDate(created_at)}
        </span>
      </DetailRow>
      <DetailRow label={t("detail.updatedAt")}>
        <span className="inline-flex items-center gap-1">
          <CalendarDays size={13} /> {formatDate(updated_at)}
        </span>
      </DetailRow>
    </div>
  );
}

/** The numbers the list row shows: documents, turnover, last activity. */
export function PartnerStats({ partner }: { partner: Partner }) {
  const { t } = useTranslation("partners");
  const turnover = usePartnerTurnover();
  return (
    <div className="flex flex-wrap gap-4 text-sm text-on-secondary">
      <span className="tabular-nums">
        {t("stats.documents", { count: partner.document_count ?? 0 })}
      </span>
      <span>
        {t("stats.totalDetail")}:{" "}
        <span className="text-on-secondary tabular-nums">
          {turnover(partner) ?? "—"}
        </span>
      </span>
      <span>
        {t("stats.lastActivity")}:{" "}
        <span className="text-on-secondary">
          {formatDate(partner.last_activity_at)}
        </span>
      </span>
    </div>
  );
}
