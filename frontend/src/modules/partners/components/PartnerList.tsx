import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Building2, Power, PowerOff, Pencil } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import {
  BreakableEmail,
  HelpField,
  PhoneList,
  PhoneListRow,
  Table,
  TableOrCards,
  Th,
} from "@/module-sdk";
import { formatDate } from "@/utils/formatters";
import { usePartnerTurnover } from "@/modules/partners/hooks/usePartnerTurnover";
import type { Partner, PartnerType } from "@/types";

const TYPE_BADGES: Record<PartnerType, string> = {
  SUPPLIER: "bg-primary-50 text-primary-700",
  CUSTOMER: "bg-accent-50 text-accent-700",
  BOTH: "bg-primary-50 text-primary-700",
  SERVICE_PROVIDER: "bg-amber-50 text-amber-700",
  MANUFACTURER: "bg-surface-raised text-on-secondary",
  EMPLOYEE: "bg-accent-50 text-accent-700",
};

interface Props {
  partners: Partner[];
  canWrite: boolean;
  onOpen: (partner: Partner) => void;
  onEdit: (partner: Partner) => void;
  onToggleActive: (partner: Partner) => void;
}

/**
 * A `<table>` where a row has columns (§14.1); framed rows on a phone, where a row is a
 * touch target.
 */
export function PartnerList(props: Props) {
  return (
    <TableOrCards
      table={<PartnerTable {...props} />}
      cards={<PartnerRows {...props} />}
    />
  );
}

function useLastActivity() {
  return (partner: Partner) => formatDate(partner.last_activity_at);
}

const typeLabel = (t: TFunction<"partners">, partner: Partner) =>
  t(`types.${partner.type}`);

function TypeBadge({ partner }: { partner: Partner }) {
  const { t } = useTranslation("partners");
  return (
    <span
      className={cn(
        "text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap",
        TYPE_BADGES[partner.type as PartnerType],
      )}
    >
      {typeLabel(t, partner)}
    </span>
  );
}

function InactiveBadge() {
  const { t } = useTranslation("partners");
  return (
    <span className="text-xs px-2 py-0.5 rounded-full bg-surface-raised text-on-secondary whitespace-nowrap">
      {t("status.inactive")}
    </span>
  );
}

/**
 * Edit | Deactivate. The divider and the danger colour set the destructive one apart
 * before the tap (§2.13a). Icon-only, so each carries `aria-label` and `title` with the
 * same words (§11.4).
 */
function PartnerActions({
  partner,
  onEdit,
  onToggleActive,
}: Pick<Props, "onEdit" | "onToggleActive"> & { partner: Partner }) {
  const { t } = useTranslation("partners");
  const toggleLabel = partner.is_active
    ? t("actions.deactivate")
    : t("actions.activate");
  return (
    <div className="flex items-center gap-1 shrink-0">
      <Button
        variant="ghost"
        size="icon"
        aria-label={t("actions.edit")}
        title={t("actions.edit")}
        onClick={(e) => {
          e.stopPropagation();
          onEdit(partner);
        }}
      >
        <Pencil size={16} />
      </Button>
      <span aria-hidden="true" className="w-px h-5 shrink-0 bg-border mx-1" />
      <Button
        variant={partner.is_active ? "ghostDanger" : "ghost"}
        size="icon"
        aria-label={toggleLabel}
        title={toggleLabel}
        onClick={(e) => {
          e.stopPropagation();
          onToggleActive(partner);
        }}
      >
        {partner.is_active ? (
          <PowerOff size={16} />
        ) : (
          <Power size={16} className="text-accent-600" />
        )}
      </Button>
    </div>
  );
}

function PartnerTable({ partners, canWrite, onOpen, ...actions }: Props) {
  const { t } = useTranslation("partners");
  const turnover = usePartnerTurnover();
  const lastActivity = useLastActivity();
  return (
    <div className="relative overflow-x-auto rounded-lg border border-border bg-surface-card">
      {/* Narrower cells than the default, so the actions stay on a laptop. */}
      <Table
        caption={t("title")}
        className="min-w-[720px] [&_td]:px-3 [&_th]:px-3"
      >
        <thead>
          <tr>
            <Th>{t("columns.name")}</Th>
            <Th>{t("columns.type")}</Th>
            <Th>{t("columns.taxId")}</Th>
            <Th>{t("columns.contact")}</Th>
            <Th className="text-right">{t("columns.documents")}</Th>
            {/* Named, or every cell would be announced with the "?" too. */}
            <Th className="text-right" aria-label={t("stats.total")}>
              <HelpField
                label={t("stats.total")}
                help={t("stats.totalDetail")}
                className="font-normal normal-case tracking-normal [&>div]:flex-wrap [&>div]:justify-end [&>div>span]:tracking-wider [&>p]:ml-auto [&>p]:max-w-[12rem]"
              />
            </Th>
            <Th className="whitespace-nowrap">{t("columns.lastActivity")}</Th>
            {canWrite && (
              <Th>
                <span className="sr-only">{t("columns.actions")}</span>
              </Th>
            )}
          </tr>
        </thead>
        <tbody>
          {partners.map((partner) => (
            <tr
              key={partner.id}
              className={cn(
                "border-b border-border last:border-b-0 cursor-pointer transition-colors hover:bg-surface-raised",
                !partner.is_active && "opacity-60",
              )}
              onClick={() => onOpen(partner)}
            >
              <td className="px-4 py-2.5">
                <div className="flex items-center gap-2 min-w-[12rem]">
                  <Building2 size={16} className="shrink-0 text-primary-600" />
                  <Button
                    variant="ghost"
                    size="inline"
                    className="min-w-0 break-words text-left font-semibold text-on hover:bg-transparent active:bg-transparent"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpen(partner);
                    }}
                  >
                    {partner.name}
                  </Button>
                  {!partner.is_active && <InactiveBadge />}
                </div>
              </td>
              <td className="px-4 py-2.5">
                <TypeBadge partner={partner} />
              </td>
              <td className="px-4 py-2.5 text-on-secondary">
                {partner.tax_id ?? "—"}
              </td>
              <td className="px-4 py-2.5 text-xs text-on-secondary">
                <div className="flex flex-col">
                  {partner.contact_person && (
                    <span className="break-words">
                      {partner.contact_person}
                    </span>
                  )}
                  {partner.email && (
                    <span className="break-words">
                      <BreakableEmail email={partner.email} />
                    </span>
                  )}
                  {partner.phone && (
                    <span className="break-words">{partner.phone}</span>
                  )}
                </div>
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums">
                {partner.document_count ?? 0}
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums">
                {turnover(partner) ?? "—"}
              </td>
              <td className="px-4 py-2.5 text-on-secondary">
                {lastActivity(partner)}
              </td>
              {canWrite && (
                <td className="px-4 py-2.5">
                  <PartnerActions partner={partner} {...actions} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

/**
 * A phone's rows: who the partner is and, with documents, the turnover. The rest and
 * the buttons are in the sheet a tap opens.
 */
function PartnerRows({ partners, onOpen }: Pick<Props, "partners" | "onOpen">) {
  const { t } = useTranslation("partners");
  const turnover = usePartnerTurnover();
  return (
    <PhoneList>
      {partners.map((partner) => {
        const documents = partner.document_count ?? 0;
        const amount = turnover(partner);
        // Unnamed, an amount beside a customer reads as money owed.
        const underAmount = [
          amount && t("stats.total"),
          // One piece, so a long label leaves the count whole on the next line.
          documents > 0 &&
            t("stats.documents", { count: documents }).replaceAll(
              " ",
              "\u00a0",
            ),
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <PhoneListRow
            key={partner.id}
            data-testid="partner-card"
            title={partner.name}
            onOpen={() => onOpen(partner)}
            badges={partner.is_active ? undefined : <InactiveBadge />}
            value={amount}
            subValue={underAmount}
          >
            <p className="mt-0.5 break-words text-xs text-on-muted">
              {typeLabel(t, partner)}
              {partner.email && (
                <>
                  {" · "}
                  <span>
                    <BreakableEmail email={partner.email} />
                  </span>
                </>
              )}
            </p>
          </PhoneListRow>
        );
      })}
    </PhoneList>
  );
}
