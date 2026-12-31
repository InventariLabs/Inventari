import { useState, useMemo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, ArrowRight, Check } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { QueryFailure } from "@/components/ui/QueryResult";
import { cn } from "@/lib/utils";
import {
  useProfiles,
  useProfileSwitchApply,
  useProfileSwitchPreview,
} from "@/modules/onboarding/moduleApi";
import { useOrganization } from "@/modules/settings/hooks/useOrganization";
import { useModuleLabels } from "@/hooks/useModuleLabels";
import { useAvailableModules } from "@/modules/settings/hooks/useModules";
import { useProfileLabels } from "@/modules/settings/hooks/useProfileLabels";
import type { ProductProfile, ProfileSwitchDiff } from "@/types";

/**
 * Admin-only UI to switch the active product profile.
 *
 * Picking another profile runs the preview (POST /switch-profile with
 * dry_run=true) and shows the diff. "Apply" asks for confirmation, naming the
 * modules being disabled, then sends dry_run=false.
 *
 * The active profile's card carries "Apply again": nothing is enabled or
 * disabled, but the profile's setup runs again in this session's language,
 * which is the only way to rename things seeded by profiles the organization
 * left.
 *
 * Every profile label here goes through `useProfileLabels`, never the
 * registry's English (docs/MODULE_NAMES.md § "Workspace mode names").
 */
export function WorkspaceModeSettings() {
  const { t } = useTranslation(["launcher", "common"]);
  const {
    data: profiles,
    isLoading: loadingProfiles,
    isError: profilesFailed,
    error: profilesError,
    refetch: refetchProfiles,
  } = useProfiles();
  const { data: org } = useOrganization();
  const previewMutation = useProfileSwitchPreview();
  const applyMutation = useProfileSwitchApply();
  const moduleLabels = useModuleLabels();
  const { data: moduleCatalogue } = useAvailableModules();
  const profileLabels = useProfileLabels();
  /**
   * The module's translated name (docs/MODULE_NAMES.md), or null for one
   * without a catalogue entry: the shell modules (`categories`, `core`), which
   * are always on and do not belong in a profile switch.
   */
  const describeModule = useCallback(
    (id: string): string | null => {
      const entry = moduleCatalogue?.find((mod) => mod.name === id);
      if (!entry) return null;
      return moduleLabels(entry).name;
    },
    [moduleCatalogue, moduleLabels],
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [diff, setDiff] = useState<ProfileSwitchDiff | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reapplyOpen, setReapplyOpen] = useState(false);

  const activeId = org?.active_profile_id ?? null;

  const selectedProfile: ProductProfile | null = useMemo(() => {
    if (!selectedId || !profiles) return null;
    return profiles.find((p) => p.id === selectedId) ?? null;
  }, [selectedId, profiles]);

  const profileNames = useMemo(
    () => new Map((profiles ?? []).map((p) => [p.id, profileLabels(p).name])),
    [profiles, profileLabels],
  );
  const profileLabel = (id: string | null) =>
    id ? (profileNames.get(id) ?? id) : "—";

  const sameAsActive = !selectedId || selectedId === activeId;
  const isMutating = previewMutation.isPending || applyMutation.isPending;
  const hasDisables =
    !!diff && diff.disable.length + diff.cascade_disable.length > 0;

  function handleSelect(profileId: string) {
    setSelectedId(profileId);
    setDiff(null);
    previewMutation.mutate(profileId, {
      onSuccess: (result) => setDiff(result.diff),
    });
  }

  async function handleConfirmApply() {
    if (!selectedId) return;
    await applyMutation.mutateAsync(selectedId);
    setConfirmOpen(false);
    setDiff(null);
    setSelectedId(null);
  }

  async function handleConfirmReapply() {
    if (!activeId) return;
    await applyMutation.mutateAsync(activeId);
    setReapplyOpen(false);
  }

  if (loadingProfiles) {
    return (
      <Card className="p-6">
        <div className="flex items-center gap-2 text-on-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("launcher:workspace.loading")}</span>
        </div>
      </Card>
    );
  }

  // A failed read must not show "No workspace modes available.", which
  // describes the installation.
  if (profilesFailed) {
    return (
      <Card className="p-6">
        <h2 className="text-sm md:text-base font-semibold text-on">
          {t("common:settings.myModules.setTitle")}
        </h2>
        <div className="mt-3">
          <QueryFailure
            error={profilesError}
            message={t("common:settings.myModules.profilesLoadFailed")}
            onRetry={() => refetchProfiles()}
          />
        </div>
      </Card>
    );
  }

  if (!profiles || profiles.length === 0) {
    return (
      <Card className="p-6">
        <p className="text-sm text-on-muted">{t("launcher:workspace.empty")}</p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card className="p-6">
        {/* Two cards share the page, so this one names itself. */}
        <h2 className="text-sm md:text-base font-semibold text-on">
          {t("common:settings.myModules.setTitle")}
        </h2>
        <p className="mt-1 text-sm text-on-muted">
          {t("common:settings.myModules.setHint")}
        </p>

        {/* Not a list: the role would take the list away from its items. */}
        <div role="radiogroup" className="mt-4 space-y-2">
          {profiles.map((profile) => {
            const isActive = profile.id === activeId;
            const isSelected = profile.id === selectedId;
            // The radio group always has a checked value: the explicit pick, or
            // the active profile when nothing was picked yet.
            const isChecked = profile.id === (selectedId ?? activeId);
            const labels = profileLabels(profile);
            return (
              <div
                key={profile.id}
                className={cn(
                  "relative rounded-xl border transition-colors",
                  isSelected
                    ? "border-primary-500 bg-primary-50/40 dark:bg-primary-950/20"
                    : "border-border hover:bg-surface-raised",
                  isActive && "ring-1 ring-accent-300",
                )}
              >
                <label
                  className={cn(
                    "flex items-start gap-3 p-3 cursor-pointer",
                    // From md up the re-apply button sits on the card's right
                    // edge, so the text keeps clear of it. Below md the button
                    // gets its own row.
                    isActive && "md:pr-40",
                  )}
                >
                  <input
                    type="radio"
                    name="workspace-mode"
                    value={profile.id}
                    checked={isChecked}
                    onChange={() => handleSelect(profile.id)}
                    className="mt-1 h-4 w-4 text-primary-600 focus:ring-primary-500"
                    aria-label={labels.name}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-on">
                        {labels.name}
                      </span>
                      {isActive && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-accent-700 bg-accent-50 rounded-md px-1.5 py-0.5">
                          <Check size={10} strokeWidth={3} />
                          {t("launcher:workspace.current")}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-on-muted mt-0.5">
                      {labels.description}
                    </p>
                  </div>
                </label>
                {/* A button, because a click on the already checked radio fires
                    nothing. It sits outside the label, where a click belongs to
                    the radio. */}
                {isActive && (
                  <div className="pb-3 pl-10 pr-3 md:absolute md:right-3 md:top-3 md:p-0">
                    <Button
                      type="button"
                      variant="secondary"
                      className="w-full md:w-auto"
                      onClick={() => setReapplyOpen(true)}
                      disabled={isMutating}
                      data-testid="workspace-reapply-button"
                      title={t("launcher:workspace.reapplyHint")}
                    >
                      {t("launcher:workspace.reapply")}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="primary"
            onClick={() => setConfirmOpen(true)}
            disabled={!selectedId || sameAsActive || !diff || isMutating}
            data-testid="workspace-apply-button"
          >
            {applyMutation.isPending && (
              <Loader2 className="h-4 w-4 animate-spin" />
            )}
            {t("launcher:workspace.apply")}
            <ArrowRight size={16} />
          </Button>
          {!sameAsActive && selectedProfile && (
            <span className="text-xs text-on-muted">
              {t("launcher:workspace.target", {
                name: profileLabels(selectedProfile).name,
              })}
            </span>
          )}
        </div>
      </Card>

      {previewMutation.isPending && (
        <div
          className="h-24 animate-pulse rounded-xl bg-surface-raised"
          role="status"
          aria-label={t("launcher:workspace.previewLoading")}
        />
      )}

      {diff && (
        <DiffCard
          diff={diff}
          profileLabel={profileLabel}
          describeModule={describeModule}
        />
      )}

      <ConfirmDialog
        open={confirmOpen}
        title={t("launcher:workspace.confirmTitle", {
          name: selectedProfile ? profileLabels(selectedProfile).name : "",
        })}
        message={t("launcher:workspace.confirmMessage")}
        confirmLabel={t("launcher:workspace.confirmApply")}
        cancelLabel={t("common:actions.cancel")}
        variant={hasDisables ? "warning" : "default"}
        onConfirm={handleConfirmApply}
        onCancel={() => setConfirmOpen(false)}
      >
        {diff && (
          <>
            <DiffRow
              label={t("launcher:workspace.diffDisable")}
              items={diff.disable}
              variant="remove"
              describe={describeModule}
            />
            {diff.cascade_disable.length > 0 && (
              <DiffRow
                label={t("launcher:workspace.diffCascade")}
                items={diff.cascade_disable}
                variant="cascade"
                describe={describeModule}
                hint={t("launcher:workspace.diffCascadeHint")}
              />
            )}
            {diff.module_config_overwrite.length > 0 && (
              <DiffRow
                label={t("launcher:workspace.diffConfig")}
                items={diff.module_config_overwrite}
                variant="neutral"
                describe={describeModule}
                hint={t("launcher:workspace.confirmConfigHint")}
              />
            )}
          </>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={reapplyOpen}
        title={t("launcher:workspace.confirmReapplyTitle", {
          name: profileLabel(activeId),
        })}
        message={t("launcher:workspace.confirmReapplyMessage")}
        confirmLabel={t("launcher:workspace.confirmReapply")}
        cancelLabel={t("common:actions.cancel")}
        variant="default"
        onConfirm={handleConfirmReapply}
        onCancel={() => setReapplyOpen(false)}
      />
    </div>
  );
}

/** What a profile switch would change, read before it is applied. */
function DiffCard({
  diff,
  profileLabel,
  describeModule,
}: {
  diff: ProfileSwitchDiff;
  profileLabel: (id: string | null) => string;
  describeModule: (id: string) => string | null;
}) {
  const { t } = useTranslation(["launcher"]);
  return (
    <Card className="p-6" data-testid="workspace-diff">
      <h3 className="text-sm font-semibold text-on">
        {t("launcher:workspace.diffTitle")}
      </h3>
      <p className="text-xs text-on-muted mt-0.5">
        {t("launcher:workspace.diffSubtitle", {
          from: profileLabel(diff.from_profile_id),
          to: profileLabel(diff.to_profile_id),
        })}
      </p>
      <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
        <DiffRow
          label={t("launcher:workspace.diffEnable")}
          items={diff.enable}
          variant="add"
          describe={describeModule}
        />
        <DiffRow
          label={t("launcher:workspace.diffDisable")}
          items={diff.disable}
          variant="remove"
          describe={describeModule}
        />
        {diff.cascade_disable.length > 0 && (
          <DiffRow
            label={t("launcher:workspace.diffCascade")}
            items={diff.cascade_disable}
            variant="cascade"
            describe={describeModule}
            hint={t("launcher:workspace.diffCascadeHint")}
          />
        )}
        <DiffRow
          label={t("launcher:workspace.diffUnchanged")}
          items={diff.unchanged}
          variant="neutral"
          describe={describeModule}
        />
        <DiffRow
          label={t("launcher:workspace.diffManualKept")}
          items={diff.manual_kept}
          variant="neutral"
          describe={describeModule}
        />
        {diff.module_config_overwrite.length > 0 && (
          <DiffRow
            label={t("launcher:workspace.diffConfig")}
            items={diff.module_config_overwrite}
            variant="neutral"
            describe={describeModule}
            hint={t("launcher:workspace.diffConfigHint")}
          />
        )}
      </dl>
      {diff.offer_location_renumbering && (
        <p
          className="mt-4 rounded-lg bg-surface-raised px-3 py-2 text-sm text-on-secondary"
          data-testid="workspace-renumber-offer"
        >
          {t("launcher:workspace.renumberOffer")}
        </p>
      )}
    </Card>
  );
}

interface DiffRowProps {
  label: string;
  items: string[];
  variant: "add" | "remove" | "cascade" | "neutral";
  /** Module id → user-visible name, or null when it should not be listed. */
  describe: (id: string) => string | null;
  hint?: string;
}

function DiffRow({ label, items, variant, describe, hint }: DiffRowProps) {
  const named = items
    .map((item) => ({ id: item, name: describe(item) }))
    .filter(
      (entry): entry is { id: string; name: string } => entry.name !== null,
    );
  if (named.length === 0) return null;
  const colour =
    variant === "add"
      ? "text-accent-700 bg-accent-50"
      : variant === "remove"
        ? "text-rose-700 bg-rose-50"
        : variant === "cascade"
          ? "text-amber-700 bg-amber-50"
          : "text-on-secondary bg-surface-raised";
  return (
    <div>
      <dt className="text-xs font-medium text-on-muted">{label}</dt>
      {hint && <p className="text-xs text-on-muted mt-0.5">{hint}</p>}
      <dd className="mt-1 flex flex-wrap gap-1">
        {named.map((entry) => (
          <span
            key={entry.id}
            className={cn(
              "inline-flex items-center text-xs font-medium rounded-md px-2 py-0.5",
              colour,
            )}
          >
            {entry.name}
          </span>
        ))}
      </dd>
    </div>
  );
}
