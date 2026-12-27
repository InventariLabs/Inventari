import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Building2,
  Pencil,
  Power,
  PowerOff,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetBody } from "@/components/ui/Sheet";
import {
  PartnerBadges,
  PartnerDetailRows,
  PartnerStats,
} from "@/modules/partners/components/PartnerDetails";
import { PartnerGoodsSection } from "@/modules/partners/components/PartnerGoodsSection";
import { usePartner } from "@/modules/partners/hooks/usePartners";
import { usePartnerTabs } from "@/modules/partners/hooks/usePartnerTabs";
import type { Partner } from "@/types";

interface PartnerDetailSheetProps {
  partner: Partner;
  onClose: () => void;
  onEdit: (partner: Partner) => void;
  onToggleActive: (partner: Partner) => void;
  /** Whether the sheet's footer offers editing and deactivating. */
  canWrite?: boolean;
}

export function PartnerDetailSheet({
  partner,
  onClose,
  onEdit,
  onToggleActive,
  canWrite = true,
}: PartnerDetailSheetProps) {
  const { t } = useTranslation("partners");
  // The sheet opens from a list row, so the list item is the initial data;
  // GET /partners/{id} refetches it in the background so the sheet never
  // shows stale contact details or counts.
  const { data: fresh } = usePartner(partner.id, partner);
  const p = fresh ?? partner;

  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={t("detail.title")}>
      <div className="flex items-start gap-3 p-5 border-b border-border">
        <div className="shrink-0 w-11 h-11 rounded-full bg-primary-50 flex items-center justify-center">
          <Building2 size={20} className="text-primary-600" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-base md:text-lg font-semibold text-on break-words">
            {p.name}
          </h2>
          <div className="mt-0.5">
            <PartnerBadges partner={p} />
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t("common:actions.close")}
          className="rounded-full text-on-muted"
        >
          <X size={18} />
        </Button>
      </div>

      <SheetBody className="p-5" data-testid="partner-detail-body">
        <PartnerDetailRows partner={p} />
        <div className="mt-3.5 md:mt-5">
          <PartnerStats partner={p} />
        </div>
        <PartnerGoodsSection partnerId={p.id} partnerName={p.name} />
        <PartnerPageLinks partner={p} />
      </SheetBody>

      {canWrite && (
        <PartnerSheetFooter
          partner={p}
          onEdit={onEdit}
          onToggleActive={onToggleActive}
        />
      )}
    </Sheet>
  );
}

const LINK_ROW =
  "flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5 text-sm text-on hover:bg-surface-raised";

/**
 * The way from the quick view to the partner's page, and to each tab an
 * enabled module puts on it, with the number the module counts for it.
 *
 * The sheet is the quick look from the list; the page holds what the
 * partner's records add up to — the documents, the orders.
 */
function PartnerPageLinks({ partner }: { partner: Partner }) {
  const { t } = useTranslation("partners");
  const tabs = usePartnerTabs();

  return (
    <div className="mt-3.5 md:mt-5 space-y-2">
      <Link to={`/partners/${partner.id}`} className={LINK_ROW}>
        <span className="font-medium">{t("detail.openPage")}</span>
        <ArrowRight size={15} className="text-on-muted" />
      </Link>
      {tabs.length > 0 && (
        <h3 className="pt-3 text-xs font-medium uppercase tracking-wide text-on-muted">
          {t("detail.related")}
        </h3>
      )}
      {tabs.map(({ tab }) => {
        const Icon = tab.icon;
        const count = tab.count?.(partner);
        return (
          <Link
            key={tab.key}
            to={`/partners/${partner.id}?tab=${encodeURIComponent(tab.key)}`}
            className={LINK_ROW}
          >
            <span className="inline-flex items-center gap-2">
              {Icon && <Icon size={15} className="text-on-muted" />}
              {t(tab.label)}
              {count != null && (
                <span className="text-xs text-on-muted tabular-nums">
                  {count}
                </span>
              )}
            </span>
            <ArrowRight size={15} className="text-on-muted" />
          </Link>
        );
      })}
    </div>
  );
}

/**
 * The sheet's own actions, on their own.
 *
 * Split out because the sheet had reached the complexity ceiling reading a
 * partner's fields; deciding what a reader may do with one is a separate
 * question from displaying it.
 */
function PartnerSheetFooter({
  partner,
  onEdit,
  onToggleActive,
}: {
  partner: Partner;
  onEdit: (partner: Partner) => void;
  onToggleActive: (partner: Partner) => void;
}) {
  const { t } = useTranslation("partners");
  return (
    <div className="bar-controls flex items-center justify-end gap-2 p-5 border-t border-border">
      <Button
        variant={partner.is_active ? "ghostDanger" : "outline"}
        onClick={() => onToggleActive(partner)}
      >
        {partner.is_active ? (
          <>
            <PowerOff size={15} />
            {t("actions.deactivate")}
          </>
        ) : (
          <>
            <Power size={15} className="text-accent-600" />
            {t("actions.activate")}
          </>
        )}
      </Button>
      <Button onClick={() => onEdit(partner)} leftIcon={<Pencil size={16} />}>
        {t("actions.edit")}
      </Button>
    </div>
  );
}
