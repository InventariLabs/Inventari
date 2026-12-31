import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { QueryError } from "@/components/ui/QueryResult";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import LoadingSpinner from "@/components/LoadingSpinner";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import {
  PageSaveProvider,
  SettingsSaveBar,
  usePageSave,
  usePageSavePart,
} from "@/module-sdk";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  useDocumentProfile,
  useDocumentPresets,
  useUpdateDocumentProfile,
  useApplyDocumentPreset,
} from "@/modules/warehouse/hooks/useDocumentProfile";
import { usePresetApply } from "@/modules/warehouse/hooks/usePresetApply";
import { useDocumentProfileDraft } from "@/modules/warehouse/hooks/useDocumentProfileDraft";
import {
  ApprovalsPanel,
  FloorPanel,
  NumberingPanel,
  PresetsPanel,
  PrintoutsPanel,
  PutawayPanel,
  ReceivingPanel,
  TrackingPanel,
} from "@/modules/warehouse/components/ConfigurationPanels";
import { ReceivingSettingsSection } from "@/modules/warehouse/components/ReceivingSettingsSection";

const SECTIONS = [
  "receiving",
  "putaway",
  "printouts",
  "numbering",
  "approvals",
  "floor",
  "tracking",
  "presets",
] as const;
type Section = (typeof SECTIONS)[number];

/**
 * The section of a page-Save part, where it has exactly one; the profile form
 * spans several, so its refusal names none.
 */
const SECTION_OF_PART: Record<string, Section> = {
  "moduleSettings:warehouse": "receiving",
  receivingModes: "putaway",
  printLayout: "printouts",
  pickOrder: "floor",
  trackingLinks: "tracking",
};

/** The profile did not load. The receiving tolerance is its own query and
 * stays; if it failed too, the page's one block speaks for both. */
function ProfileLoadFailed({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <div className="space-y-5 md:space-y-8">
      <ReceivingSettingsSection quietOnFailure />
      <SettingsSaveBar
        guardLabel={t("profile.guardName")}
        successMessage={t("profile.saveSuccess")}
        failureMessage={t("profile.saveFailed")}
      />
      <QueryError
        error={error}
        message={t("profile.loadFailed")}
        onRetry={onRetry}
      />
    </div>
  );
}

export default function DocumentProfileSettingsPage() {
  // Every section registers its edit here; `SettingsSaveBar` writes them
  // together.
  return (
    <PageSaveProvider>
      <ConfigurationPage />
    </PageSaveProvider>
  );
}

function ConfigurationPage() {
  const { t } = useTranslation("warehouse");
  const { setHeader } = useModulePageHeader();
  const canManage = useCanManage("warehouse");
  // The per-warehouse receiving choice needs only the write grant.
  const canWrite = useCanWrite("warehouse");
  const wide = useMediaQuery("(min-width: 768px)");
  const [params, setParams] = useSearchParams();
  const asked = params.get("section");
  const section: Section = SECTIONS.includes(asked as Section)
    ? (asked as Section)
    : "receiving";

  const {
    data: profile,
    isLoading,
    isError,
    error: profileError,
    refetch,
  } = useDocumentProfile();
  const {
    data: presets = [],
    isError: presetsFailed,
    error: presetsError,
    refetch: refetchPresets,
  } = useDocumentPresets();
  const updateMutation = useUpdateDocumentProfile();
  const applyPresetMutation = useApplyDocumentPreset();

  const draft = useDocumentProfileDraft(profile);
  const { selectedPreset, setSelectedPreset, isDirty, syncLocalState } = draft;
  const { pricing, numbering, approvals, rules } = draft;

  // A counter in their `key` restarts sections keeping their own state (print
  // layout), which `syncLocalState` does not reach, when the row is rewritten.
  const [rowRewrites, setRowRewrites] = useState(0);
  const syncAfterRewrite = (saved: Parameters<typeof syncLocalState>[0]) => {
    syncLocalState(saved);
    setRowRewrites((n) => n + 1);
  };

  // Marked in the navigation: the reader may be in another section.
  const { failedKeys } = usePageSave();
  const refusedSections = new Set(
    [...failedKeys].map((key) => SECTION_OF_PART[key]).filter(Boolean),
  );

  useEffect(() => {
    setHeader({
      title: t("settings.moduleTitle"),
      subtitle: t("settings.moduleSubtitle"),
    });
  }, [t, setHeader]);

  const { applyPreset, confirmDialogProps } = usePresetApply({
    profile,
    syncLocalState: syncAfterRewrite,
    applyPresetMutation,
    updateMutation,
  });

  // The select already shows the new name, so a refusal restores the old one.
  const handleApplyPreset = async (presetName: string) => {
    const { declined, restoredName } = await applyPreset(presetName);
    if (declined) setSelectedPreset(restoredName);
  };

  // The bar reports the refusal.
  usePageSavePart("profile", isDirty, async () => {
    const saved = await updateMutation.mutateAsync(draft.update);
    syncLocalState(saved);
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <LoadingSpinner />
      </div>
    );
  }

  if (isError)
    return <ProfileLoadFailed error={profileError} onRetry={() => refetch()} />;

  // Static keys, so the catalogue check can see each one is read.
  const labels: Record<Section, string> = {
    receiving: t("configuration.sections.receiving"),
    putaway: t("configuration.sections.putaway"),
    printouts: t("configuration.sections.printouts"),
    numbering: t("configuration.sections.numbering"),
    approvals: t("configuration.sections.approvals"),
    floor: t("configuration.sections.floor"),
    tracking: t("configuration.sections.tracking"),
    presets: t("configuration.sections.presets"),
  };

  const panels: Record<Section, React.ReactNode> = {
    receiving: <ReceivingPanel rules={rules} />,
    putaway: <PutawayPanel canWrite={canWrite} />,
    printouts: <PrintoutsPanel key={rowRewrites} />,
    numbering: (
      <NumberingPanel pricing={pricing} numbering={numbering} rules={rules} />
    ),
    approvals: (
      <ApprovalsPanel
        approvals={approvals}
        currency={pricing.values.defaultCurrency}
      />
    ),
    floor: <FloorPanel rules={rules} />,
    tracking: <TrackingPanel />,
    presets: (
      <PresetsPanel
        selectedPreset={selectedPreset}
        presets={presets}
        isPending={applyPresetMutation.isPending}
        onChange={setSelectedPreset}
        onApply={handleApplyPreset}
        failed={presetsFailed}
        error={presetsError}
        onRetry={() => void refetchPresets()}
      />
    ),
  };

  return (
    // No ad-hoc max-w: ModuleShell owns padding.
    <div className="space-y-4 md:space-y-6 pb-8 animate-in fade-in duration-300">
      {/* The form stays readable to everyone; only Save is administration. */}
      <ReadOnlyNotice module="warehouse" right="manage" />
      <Tabs
        defaultValue="receiving"
        value={section}
        onValueChange={(next) =>
          setParams({ section: next }, { replace: true })
        }
        orientation={wide ? "vertical" : "horizontal"}
        className="md:flex md:items-start md:gap-6"
      >
        <TabsList
          aria-label={t("configuration.nav")}
          className="w-full md:sticky md:top-2 md:w-64 md:shrink-0 md:flex-col md:items-stretch md:[justify-content:flex-start]"
        >
          {SECTIONS.map((key) => (
            <TabsTrigger
              key={key}
              value={key}
              className="md:w-full md:justify-start"
            >
              {labels[key]}
              {refusedSections.has(key) && (
                <>
                  <span
                    aria-hidden
                    className="h-2 w-2 shrink-0 rounded-full bg-red-600"
                  />
                  <span className="sr-only">
                    {t("configuration.sectionRefused")}
                  </span>
                </>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="min-w-0 flex-1">
          {/* One fieldset, so later controls are disabled too. Panels stay
              mounted (`forceMount`) so edits wait for Save across sections.
              `min-w-0`: a fieldset defaults to min-content. */}
          <fieldset disabled={!canManage} className="m-0 min-w-0 border-0 p-0">
            {SECTIONS.map((key) => (
              <TabsContent
                key={key}
                value={key}
                forceMount
                // Radix leaves a force-mounted panel visible; `hidden` hides
                // it.
                hidden={key !== section}
                className="mt-4 space-y-4 md:space-y-6 md:mt-0"
              >
                {panels[key]}
              </TabsContent>
            ))}
          </fieldset>
        </div>
      </Tabs>
      {canManage && (
        <SettingsSaveBar
          guardLabel={t("profile.guardName")}
          successMessage={t("profile.saveSuccess")}
          failureMessage={t("profile.saveFailed")}
        />
      )}
      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
