import { useEffect, useState, useRef } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Building2, Pencil, Power, PowerOff } from "lucide-react";
import {
  Button,
  Card,
  ConfirmDialog,
  isNotFoundError,
  LoadingSpinner,
  QueryError,
  ReadOnlyNotice,
  RecordNotFound,
  SlotContent,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TypedSlot,
  useCanWrite,
  useModulePageHeader,
  useQueuedSearchParams,
  useRecordOnPhone,
  StaleRecordNotice,
  PageActions,
} from "@/module-sdk";
import PartnerFormModal from "@/modules/partners/components/PartnerFormModal";
import { PartnerDataPhone } from "@/modules/partners/components/PartnerDataPhone";
import {
  PartnerBadges,
  PartnerDetailRows,
  PartnerStats,
} from "@/modules/partners/components/PartnerDetails";
import { PartnerGoodsSection } from "@/modules/partners/components/PartnerGoodsSection";
import { usePartner } from "@/modules/partners/hooks/usePartners";
import {
  usePartnerTabs,
  type PartnerTabContribution,
} from "@/modules/partners/hooks/usePartnerTabs";
import { usePartnerToggleActive } from "@/modules/partners/hooks/usePartnerToggleActive";
import type { Partner } from "@/types";

/** The core's own tab; a module's tab is addressed by its `key`. */
const DATA_TAB = "data";

/**
 * One partner on a page of its own: the core's data first, then a tab for
 * each enabled module that fills `partner_tab`, in their priority order.
 * `?tab=<key>` opens a given tab, so a link can land on a module's records;
 * a key no enabled module answers to opens the data.
 */
export default function PartnerPage() {
  const { t } = useTranslation("partners");
  const { id } = useParams<{ id: string }>();
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("partners");
  const { data: partner, isLoading, error, refetch } = usePartner(id);
  const tabs = usePartnerTabs();
  const [params, writeParams] = useQueuedSearchParams();
  const asked = params.get("tab");
  const tab = asked && tabs.some((c) => c.tab.key === asked) ? asked : DATA_TAB;
  const [editing, setEditing] = useState(false);
  const { toggleActive, confirmDialogProps } = usePartnerToggleActive();
  // The header's menu asks too, through the latest closure.
  const toggle = useRef((_: Partner) => {});
  useEffect(() => {
    toggle.current = (subject) => void toggleActive(subject);
  });

  useEffect(() => {
    setHeader({
      backTo: "/partners",
      title: partner?.name ?? t("title"),
      subtitle: partner?.code ?? undefined,
      statusBadge: partner ? <PartnerBadges partner={partner} /> : undefined,
      actions: partner ? (
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <PageActions
              size="default"
              actions={[
                {
                  id: "edit",
                  label: t("actions.edit"),
                  icon: <Pencil size={16} aria-hidden="true" />,
                  variant: "outline",
                  onSelect: () => setEditing(true),
                },
                {
                  id: "toggle-active",
                  label: partner.is_active
                    ? t("actions.deactivate")
                    : t("actions.activate"),
                  icon: partner.is_active ? (
                    <PowerOff size={16} aria-hidden="true" />
                  ) : (
                    <Power size={16} aria-hidden="true" />
                  ),
                  destructive: partner.is_active,
                  // From `md` up it stands under the data it switches off.
                  only: "phone",
                  onSelect: () => toggle.current(partner),
                },
              ]}
            />
          )}
          <TypedSlot
            name="partner_header_actions"
            data={{ partner }}
            className="flex flex-wrap items-center gap-2 empty:hidden"
          />
        </div>
      ) : undefined,
    });
  }, [setHeader, partner, canWrite, t]);

  if (isLoading) return <LoadingSpinner />;

  if (error && !isNotFoundError(error) && !partner) {
    return <QueryError error={error} onRetry={() => void refetch()} />;
  }

  if (!partner) {
    return (
      <RecordNotFound
        title={t("page.notFound")}
        backTo="/partners"
        backLabel={t("page.back")}
      />
    );
  }

  const openTab = (value: string) =>
    writeParams((next) => {
      if (value === DATA_TAB) next.delete("tab");
      else next.set("tab", value);
    });

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="partners" />
      <StaleRecordNotice error={error} onRetry={() => void refetch()} />
      <Tabs defaultValue={DATA_TAB} value={tab} onValueChange={openTab}>
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value={DATA_TAB} icon={<Building2 size={16} />}>
            {t("page.tabs.data")}
          </TabsTrigger>
          {tabs.map((contribution) => (
            <ModuleTabTrigger
              key={contribution.tab.key}
              contribution={contribution}
              partner={partner}
            />
          ))}
        </TabsList>
        <TabsContent value={DATA_TAB} className="pt-4">
          <PartnerDataTab
            partner={partner}
            canWrite={canWrite}
            onToggleActive={() => void toggleActive(partner)}
          />
        </TabsContent>
        {tabs.map(({ tab: { key }, component }) => (
          <TabsContent key={key} value={key} className="pt-4">
            <SlotContent
              component={component}
              data={{ partner }}
              fallback={<LoadingSpinner />}
            />
          </TabsContent>
        ))}
      </Tabs>

      {editing && (
        <PartnerFormModal partner={partner} onClose={() => setEditing(false)} />
      )}
      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}

function ModuleTabTrigger({
  contribution: { tab },
  partner,
}: {
  contribution: PartnerTabContribution;
  partner: Partner;
}) {
  const { t } = useTranslation("partners");
  const Icon = tab.icon;
  const count = tab.count?.(partner);
  return (
    <TabsTrigger value={tab.key} icon={Icon ? <Icon size={16} /> : undefined}>
      {t(tab.label)}
      {count != null && (
        <span className="text-xs text-on-muted tabular-nums">{count}</span>
      )}
    </TabsTrigger>
  );
}

/**
 * The core's data: the partner's fields, its numbers, the goods standing at
 * its places, and switching it off.
 */
function PartnerDataTab({
  partner,
  canWrite,
  onToggleActive,
}: {
  partner: Partner;
  canWrite: boolean;
  onToggleActive: () => void;
}) {
  const { t } = useTranslation("partners");
  const isPhone = useRecordOnPhone();
  if (isPhone) {
    return (
      <div className="space-y-4">
        <PartnerDataPhone partner={partner} />
        <PartnerGoodsSection
          partnerId={partner.id}
          partnerName={partner.name}
          asFrame
        />
      </div>
    );
  }
  return (
    <Card className="p-5 space-y-3.5 md:space-y-5">
      <PartnerDetailRows partner={partner} />
      <PartnerStats partner={partner} />
      <PartnerGoodsSection partnerId={partner.id} partnerName={partner.name} />
      {canWrite && (
        <div className="flex justify-end">
          <Button
            variant={partner.is_active ? "ghostDanger" : "outline"}
            leftIcon={
              partner.is_active ? (
                <PowerOff size={16} />
              ) : (
                <Power size={16} className="text-accent-600" />
              )
            }
            onClick={onToggleActive}
          >
            {partner.is_active
              ? t("actions.deactivate")
              : t("actions.activate")}
          </Button>
        </div>
      )}
    </Card>
  );
}
