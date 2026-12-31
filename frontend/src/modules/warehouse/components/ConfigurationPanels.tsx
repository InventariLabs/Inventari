import { useTranslation } from "react-i18next";
import { ArrowDownToLine, FileText, Gauge, Tags } from "lucide-react";
import { Checkbox } from "@/components/ui/Checkbox";
import { Disclosure } from "@/modules/shared/components/Disclosure";
import type { useDocumentProfileDraft } from "@/modules/warehouse/hooks/useDocumentProfileDraft";
import { ApprovalWorkflowSettings } from "./ApprovalWorkflowSettings";
import { DocumentFormatSettings } from "./DocumentFormatSettings";
import { FloorWorkSection } from "./FloorWorkSection";
import { PartnerRequirementsSection } from "./PartnerRequirementsSection";
import { PickOrderSection } from "./PickOrderSection";
import { PrintLayoutSelector } from "./PrintLayoutSelector";
import { ProfilePresetsSection } from "./ProfilePresetsSection";
import { QuarantineLocationSection } from "./QuarantineLocationSection";
import { ReceivingSettingsSection } from "./ReceivingSettingsSection";
import { TaxRatesSection } from "./TaxRatesSection";
import { RelatedScreens } from "./RelatedScreens";
import { ValueTrackingSettings } from "./ValueTrackingSettings";
import { WarehouseReceivingSection } from "./WarehouseReceivingSection";
import { TrackingLinksSection } from "./shipping/TrackingLinksSection";

type Draft = ReturnType<typeof useDocumentProfileDraft>;

const titleClasses = "text-sm font-semibold text-on";
const descriptionClasses = "text-xs text-on-secondary mt-0.5 mb-4";

/** Receiving tolerance and where held goods are put. */
export function ReceivingPanel({ rules }: Pick<Draft, "rules">) {
  return (
    <>
      <ReceivingSettingsSection />
      <QuarantineLocationSection
        quarantineLocationId={rules.values.quarantineLocationId}
        onQuarantineLocationIdChange={(quarantineLocationId) =>
          rules.change({ quarantineLocationId })
        }
        titleClassName={titleClasses}
        descriptionClassName={descriptionClasses}
      />
    </>
  );
}

/** How each warehouse receives, and the screens that carry the rules on. */
export function PutawayPanel({ canWrite }: { canWrite: boolean }) {
  const { t } = useTranslation("warehouse");
  return (
    <>
      <WarehouseReceivingSection canWrite={canWrite} />
      <RelatedScreens
        screens={[
          {
            to: "/warehouse/putaway-rules",
            icon: ArrowDownToLine,
            label: t("configuration.links.putawayRules"),
          },
          {
            to: "/warehouse/occupancy",
            icon: Gauge,
            label: t("configuration.links.occupancy"),
          },
          {
            to: "/warehouse/location-settings",
            icon: Tags,
            label: t("configuration.links.walkOrder"),
          },
        ]}
      />
    </>
  );
}

export function PrintoutsPanel() {
  const { t } = useTranslation("warehouse");
  return (
    <>
      {/* The choice that makes a copied template actually print. */}
      <PrintLayoutSelector />
      <RelatedScreens
        screens={[
          {
            to: "/warehouse/templates",
            icon: FileText,
            label: t("configuration.links.templates"),
          },
        ]}
      />
    </>
  );
}

/** Value and tax, the partner's tax ID, and — set apart — the number format. */
export function NumberingPanel({
  pricing,
  numbering,
  rules,
}: Pick<Draft, "pricing" | "numbering" | "rules">) {
  const { t } = useTranslation("warehouse");
  const price = pricing.values;
  const format = numbering.values;
  return (
    <>
      <section className="space-y-4 md:space-y-6">
        <div>
          <h2 className={titleClasses}>{t("profile.valueTracking")}</h2>
          <p className={descriptionClasses}>{t("profile.valueTrackingHint")}</p>
        </div>
        <ValueTrackingSettings
          valueTracking={price.valueTracking}
          taxHandling={price.taxHandling}
          defaultTaxRate={price.defaultTaxRate}
          defaultCurrency={price.defaultCurrency}
          onValueTrackingChange={(valueTracking) =>
            pricing.change({ valueTracking })
          }
          onTaxHandlingChange={(taxHandling) => pricing.change({ taxHandling })}
          onDefaultTaxRateChange={(defaultTaxRate) =>
            pricing.change({ defaultTaxRate })
          }
          onDefaultCurrencyChange={(defaultCurrency) =>
            pricing.change({ defaultCurrency })
          }
        />
        <Checkbox
          checked={price.valueTracking && price.requireUnitPrice}
          disabled={!price.valueTracking}
          onChange={(e) =>
            pricing.change({ requireUnitPrice: e.target.checked })
          }
          className="h-4 w-4 cursor-pointer"
          label={
            <span className="text-sm font-medium text-on">
              {t("profile.requireUnitPrice")}
            </span>
          }
        />
        {!price.valueTracking && (
          <p className="text-xs text-on-muted -mt-3">
            {t("profile.requireUnitPriceNeedsValueTracking")}
          </p>
        )}
      </section>
      <TaxRatesSection />
      <PartnerRequirementsSection
        requireTaxId={rules.values.requireTaxId}
        onRequireTaxIdChange={(requireTaxId) => rules.change({ requireTaxId })}
        titleClassName={titleClasses}
        descriptionClassName={descriptionClasses}
      />
      <Disclosure
        title={t("configuration.advanced.title")}
        hint={t("configuration.advanced.hint")}
      >
        <DocumentFormatSettings
          numberingFormat={format.numberingFormat}
          numberPadding={format.numberPadding}
          splitsSeries={numbering.splitsSeries}
          receiptSequenceFormat={numbering.receiptSequenceFormat}
          typeLabels={format.typeLabels}
          onNumberingFormatChange={(numberingFormat) =>
            numbering.change({ numberingFormat })
          }
          onNumberPaddingChange={(numberPadding) =>
            numbering.change({ numberPadding })
          }
          onTypeLabelChange={(type, label) =>
            numbering.change({
              typeLabels: { ...format.typeLabels, [type]: label },
            })
          }
        />
      </Disclosure>
    </>
  );
}

export function ApprovalsPanel({
  approvals,
  currency,
}: Pick<Draft, "approvals"> & { currency: string }) {
  const { t } = useTranslation("warehouse");
  const { approvalThreshold, approvalRequiredTypes } = approvals.values;
  return (
    <section className="space-y-4 md:space-y-6">
      <div>
        <h2 className={titleClasses}>{t("profile.approvalWorkflow")}</h2>
        <p className={descriptionClasses}>
          {t("profile.approvalWorkflowHint")}
        </p>
      </div>
      <ApprovalWorkflowSettings
        approvalThreshold={approvalThreshold}
        approvalRequiredTypes={approvalRequiredTypes}
        profileCurrency={currency || null}
        onThresholdChange={(approvalThreshold) =>
          approvals.change({ approvalThreshold })
        }
        onTypeToggle={(type, selected) =>
          approvals.change({
            approvalRequiredTypes: selected
              ? [...approvalRequiredTypes, type]
              : approvalRequiredTypes.filter((other) => other !== type),
          })
        }
      />
    </section>
  );
}

export function FloorPanel({ rules }: Pick<Draft, "rules">) {
  return (
    <>
      <FloorWorkSection
        confirmShelfByScan={rules.values.confirmShelfByScan}
        onConfirmShelfByScanChange={(confirmShelfByScan) =>
          rules.change({ confirmShelfByScan })
        }
        titleClassName={titleClasses}
        descriptionClassName={descriptionClasses}
      />
      <PickOrderSection />
    </>
  );
}

export function TrackingPanel() {
  return <TrackingLinksSection />;
}

type PresetsProps = React.ComponentProps<typeof ProfilePresetsSection>;

export function PresetsPanel(
  props: Omit<PresetsProps, "titleClassName" | "descriptionClassName">,
) {
  return (
    <ProfilePresetsSection
      {...props}
      titleClassName={titleClasses}
      descriptionClassName={descriptionClasses}
    />
  );
}
