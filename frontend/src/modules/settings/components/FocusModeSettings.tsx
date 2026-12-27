import { useState, useMemo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Loader2, ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { QueryFailure } from "@/components/ui/QueryResult";
import { cn } from "@/lib/utils";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { STANDALONE_MODULE_NAMES } from "@/lib/moduleRegistry/standaloneModuleNames";
import { useModuleLabels } from "@/hooks/useModuleLabels";
import {
  useAvailableModules,
  useMyModules,
  useFocusModule,
  useFocusModePreview,
  useFocusModeApply,
  useFocusModeExit,
} from "@/modules/settings/hooks/useModules";
import type { ModuleInfo } from "@/types";
import type { FocusModeDiff } from "@/lib/api/modules";

/**
 * The "Show only <module>" toggles on the Workspace mode page.
 *
 * Turning one on previews the change (POST /modules/focus/preview) and asks for
 * confirmation before POSTing /modules/focus, because the others are switched
 * off for the whole organization. Turning it off asks too, then DELETEs
 * /modules/focus, which puts every module back.
 *
 * While the preview runs or the question is open, the pending module reads as
 * on and the focused one as off; cancelling or a failure puts things back. A
 * failed choice survives only as the retry button's target, so it cannot read
 * as saved.
 *
 * Only modules that declared `standalone` in their manifest are listed
 * (`moduleRegistry.getStandaloneModules`), plus the module shown right now: its
 * toggle is the only way out.
 */
export function FocusModeSettings() {
  const { t, i18n } = useTranslation("common");
  const modulesQuery = useMyModules();
  const focusQuery = useFocusModule();
  const previewMutation = useFocusModePreview();
  const applyMutation = useFocusModeApply();
  const exitMutation = useFocusModeExit();
  const moduleLabels = useModuleLabels();
  const { data: moduleCatalogue } = useAvailableModules();

  // Module ids are named through `modules.<name>.name`, never from raw manifest
  // English.
  const describeModule = useCallback(
    (id: string): string | null => {
      // The catalogue only supplies the fallback for community modules, so a
      // failed catalogue read still leaves a module its label.
      const entry = moduleCatalogue?.find((mod) => mod.name === id) ?? {
        name: id,
        display_name: id,
        description: "",
      };
      return moduleLabels(entry).name;
    },
    [moduleCatalogue, moduleLabels],
  );

  /**
   * The module being previewed or confirmed, `null` while nothing is asked. It
   * is dropped when the question is answered, cancelled or its preview fails:
   * read as saved, taking it back would DELETE the focus, which answers 409
   * when there is none and deletes the real one when there is.
   */
  const [pendingId, setPendingId] = useState<string | null>(null);
  /**
   * The module whose preview failed: the retry button's target. It never drives
   * the toggle.
   */
  const failedId = previewMutation.isError
    ? (previewMutation.variables ?? null)
    : null;
  const [diff, setDiff] = useState<FocusModeDiff | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);

  const enabledModules = useMemo(
    () => modulesQuery.data ?? [],
    [modulesQuery.data],
  );
  const focusModule = focusQuery.focusModule;

  const standaloneModules = useMemo(
    () => moduleRegistry.getStandaloneModules(enabledModules),
    [enabledModules],
  );
  const listedNames = useMemo(() => {
    const names = standaloneModules.map((mod) => mod.name);
    return focusModule && !names.includes(focusModule)
      ? [focusModule, ...names]
      : names;
  }, [standaloneModules, focusModule]);

  const pendingModule = useMemo(
    () => standaloneModules.find((mod) => mod.name === pendingId) ?? null,
    [standaloneModules, pendingId],
  );

  // Core labels the pending module overrides, in the interface language with
  // English as fallback.
  const renameRows = useMemo(() => {
    const overrides =
      pendingModule && moduleRegistry.effectiveI18nOverrides(pendingModule);
    if (!overrides) return [];
    const bundle = overrides[i18n.language] ?? overrides.en ?? {};
    return Object.entries(bundle).map(([key, next]) => ({
      key,
      current: t(key),
      next,
    }));
  }, [pendingModule, i18n.language, t]);

  const moduleName = useCallback(
    (id: string | null) => (id ? (describeModule(id) ?? id) : "—"),
    [describeModule],
  );

  const isBusy =
    previewMutation.isPending ||
    applyMutation.isPending ||
    exitMutation.isPending ||
    confirmOpen ||
    exitConfirmOpen;

  async function handleToggle(moduleId: string, on: boolean) {
    if (!on) {
      // Only turning off the saved focus is an exit. Any other module is a
      // choice that was never saved, so it is dropped without asking or a
      // DELETE.
      if (moduleId !== focusModule) {
        setPendingId(null);
        setDiff(null);
        setConfirmOpen(false);
        return;
      }
      setExitConfirmOpen(true);
      return;
    }
    setPendingId(moduleId);
    setDiff(null);
    try {
      const result = await previewMutation.mutateAsync(moduleId);
      setDiff(result.diff ?? null);
      setConfirmOpen(true);
    } catch {
      // Nothing was saved, so the choice leaves the toggle. The notice below
      // reports the failure, and the mutation remembers the module for its
      // retry.
      setPendingId(null);
    }
  }

  async function handleConfirmApply() {
    if (!pendingId) return;
    await applyMutation.mutateAsync(pendingId);
    setConfirmOpen(false);
    setDiff(null);
    setPendingId(null);
  }

  function handleCancelApply() {
    setConfirmOpen(false);
    setDiff(null);
    setPendingId(null);
  }

  async function handleConfirmShowAll() {
    await exitMutation.mutateAsync();
    setExitConfirmOpen(false);
  }

  if (modulesQuery.isLoading || focusQuery.isLoading) {
    return (
      <Card className="p-6">
        <h2 className="text-sm md:text-base font-semibold text-on">
          {t("settings.myModules.focusTitle")}
        </h2>
        <div className="mt-3 flex items-center gap-2 text-on-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("settings.focus.loading")}</span>
        </div>
      </Card>
    );
  }

  if (modulesQuery.isError || focusQuery.isError) {
    return (
      <Card className="p-6">
        <h2 className="text-sm md:text-base font-semibold text-on">
          {t("settings.myModules.focusTitle")}
        </h2>
        <div className="mt-3">
          <QueryFailure
            error={modulesQuery.error ?? focusQuery.error}
            message={
              modulesQuery.isError
                ? t("settings.myModules.modulesLoadFailed")
                : t("settings.myModules.focusLoadFailed")
            }
            onRetry={() => {
              void modulesQuery.refetch();
              void focusQuery.refetch();
            }}
          />
        </div>
      </Card>
    );
  }

  const hasDisables = !!diff && diff.disable_all.length > 0;

  return (
    <div className="space-y-4">
      <Card className="p-6">
        <h2 className="text-sm md:text-base font-semibold text-on">
          {t("settings.myModules.focusTitle")}
        </h2>
        <p className="mt-1 text-sm text-on-muted">
          {t("settings.myModules.focusHint")}
        </p>

        {listedNames.length === 0 ? (
          <NothingToFocusOn
            catalogue={moduleCatalogue}
            enabledModules={enabledModules}
          />
        ) : (
          <ul className="mt-4 space-y-2">
            {listedNames.map((name) => {
              const entry = moduleCatalogue?.find((m) => m.name === name);
              const labels = moduleLabels(
                entry ?? {
                  name,
                  display_name: name,
                  description: "",
                },
              );
              return (
                <li
                  key={name}
                  className={cn(
                    "rounded-xl border p-3 transition-colors",
                    name === (pendingId ?? focusModule)
                      ? "border-primary-500 bg-primary-50/40 dark:bg-primary-950/20"
                      : "border-border",
                  )}
                >
                  <Checkbox
                    checked={name === (pendingId ?? focusModule)}
                    disabled={isBusy}
                    className="mt-0.5 self-start"
                    onChange={(event) =>
                      handleToggle(name, event.target.checked)
                    }
                    aria-label={t("settings.myModules.focusToggle", {
                      name: labels.name,
                    })}
                    label={
                      <span className="flex flex-col gap-0.5">
                        <span className="text-sm font-medium text-on">
                          {t("settings.myModules.focusToggle", {
                            name: labels.name,
                          })}
                        </span>
                        {labels.description && (
                          <span className="text-xs text-on-muted">
                            {labels.description}
                          </span>
                        )}
                      </span>
                    }
                  />
                  {failedId === name && (
                    <PreviewFailed onRetry={() => handleToggle(name, true)} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {previewMutation.isPending && (
        <div
          className="h-24 animate-pulse rounded-xl bg-surface-raised"
          role="status"
          aria-label={t("settings.focus.previewLoading")}
        />
      )}

      {previewMutation.isError &&
        failedId &&
        !listedNames.includes(failedId) && (
          <PreviewFailed onRetry={() => handleToggle(failedId, true)} />
        )}

      <ConfirmDialog
        open={confirmOpen}
        title={t("settings.focus.confirmTitle", {
          name: pendingModule ? moduleName(pendingModule.name) : "",
        })}
        message={t("settings.focus.confirmMessage")}
        confirmLabel={t("settings.focus.confirmApply")}
        cancelLabel={t("common:actions.cancel")}
        variant={hasDisables ? "warning" : "default"}
        onConfirm={() => handleConfirmApply()}
        onCancel={handleCancelApply}
      >
        {diff && (
          <FocusDiffPreview
            diff={diff}
            renameRows={renameRows}
            describe={describeModule}
          />
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={exitConfirmOpen}
        title={t("settings.focus.showAllConfirmTitle")}
        message={t("settings.focus.showAllConfirmMessage")}
        confirmLabel={t("settings.focus.showAll")}
        cancelLabel={t("common:actions.cancel")}
        variant="default"
        onConfirm={() => handleConfirmShowAll()}
        onCancel={() => setExitConfirmOpen(false)}
      />
    </div>
  );
}

/**
 * The preview's refusal, in the row whose box raised it: below the module list
 * it would be off screen on a phone.
 */
function PreviewFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation("common");
  return (
    <div
      role="alert"
      data-testid="focus-preview-failed"
      className="mt-2 rounded-lg bg-red-50 p-2"
    >
      <p className="text-xs text-on-danger">
        {t("settings.focus.previewFailed")}
      </p>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="mt-2"
        onClick={onRetry}
      >
        {t("actions.retry")}
      </Button>
    </div>
  );
}

/**
 * No enabled module can run on its own. Names the modules that could and links
 * to the App Store, already searching for that module: the one place that
 * switches a module on, with its warning about what it would bring back.
 */
function NothingToFocusOn({
  catalogue,
  enabledModules,
}: {
  catalogue: ModuleInfo[] | undefined;
  enabledModules: string[];
}) {
  const { t } = useTranslation("common");
  const moduleLabels = useModuleLabels();
  // A module the backend does not list cannot be switched on from anywhere.
  const candidates = STANDALONE_MODULE_NAMES.flatMap((name) => {
    const entry = catalogue?.find((m) => m.name === name);
    return entry ? [{ name, labels: moduleLabels(entry) }] : [];
  });
  return (
    <div className="mt-4 space-y-3" data-testid="focus-empty">
      <p className="text-sm text-on-muted">{t("settings.focus.empty")}</p>
      {candidates.length > 0 && (
        <>
          <p className="text-sm text-on-muted">
            {t("settings.focus.emptyHint")}
          </p>
          <ul className="space-y-2">
            {candidates.map(({ name, labels }) => {
              const on = enabledModules.includes(name);
              return (
                <li
                  key={name}
                  className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-on">
                        {labels.name}
                      </span>
                      <span className="inline-flex items-center text-[10px] font-medium uppercase tracking-wider text-on-secondary bg-surface-raised rounded-md px-1.5 py-0.5">
                        {on
                          ? t("settings.focus.stateEnabled")
                          : t("settings.focus.stateNotEnabled")}
                      </span>
                    </div>
                    {labels.description && (
                      <p className="text-xs text-on-muted mt-0.5">
                        {labels.description}
                      </p>
                    )}
                  </div>
                  <Link
                    to={`/apps?module=${encodeURIComponent(name)}`}
                    aria-label={t("settings.focus.enableAction", {
                      name: labels.name,
                    })}
                    className="text-sm font-medium text-on-primary hover:underline"
                  >
                    {t("settings.focus.enableLink")}
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

interface RenameRow {
  key: string;
  current: string;
  next: string;
}

/**
 * The three things showing one module does: switch off, hide from navigation,
 * rename core labels.
 */
export function FocusDiffPreview({
  diff,
  renameRows,
  describe,
}: {
  diff: FocusModeDiff;
  renameRows: RenameRow[];
  describe: (id: string) => string | null;
}) {
  const { t } = useTranslation("common");
  // Stays enabled but leaves the navigation: every enabled module with a
  // launcher tile except the one being shown.
  const hiddenNames = moduleRegistry
    .getModulesWithLauncher(diff.final_enabled_modules)
    .filter((mod) => mod.name !== diff.focus_module)
    .map((mod) => mod.name);
  // A module's overrides apply as soon as it is enabled, so most labels already
  // read the new way: those are listed as in force, not as a change with an
  // arrow.
  const pendingRenames = renameRows.filter((row) => row.current !== row.next);
  const alreadyNamed = renameRows.filter((row) => row.current === row.next);
  return (
    <Card className="p-6" data-testid="focus-diff">
      <h3 className="text-sm font-semibold text-on">
        {t("settings.focus.diffTitle")}
      </h3>
      <dl className="mt-4 grid grid-cols-1 gap-3 text-sm">
        <div>
          <DiffRow
            label={t("settings.focus.diffDisable")}
            items={diff.disable_all}
            variant="remove"
            describe={describe}
          />
          {/* The backend says which requirement takes each module down;
              `diff.warnings` is the same in English with technical names. */}
          {diff.cascade_disable.length > 0 && (
            <div className="mt-1">
              <dt className="text-xs font-medium text-on-muted">
                {t("settings.focus.reasons")}
              </dt>
              <dd>
                <ul className="mt-0.5 list-disc pl-4 space-y-0.5 text-xs text-on-muted">
                  {diff.cascade_disable.map((id) => {
                    const required = diff.cascade_reasons[id];
                    return (
                      <li key={id}>
                        {t("settings.focus.reasonRequires", {
                          name: describe(id) ?? id,
                          required: describe(required) ?? required,
                        })}
                      </li>
                    );
                  })}
                </ul>
              </dd>
            </div>
          )}
        </div>
        <DiffRow
          label={t("settings.focus.diffEnableBackground")}
          items={diff.enable}
          variant="neutral"
          describe={describe}
          hint={t("settings.focus.diffEnableBackgroundHint")}
        />
        <DiffRow
          label={t("settings.focus.diffHide")}
          items={hiddenNames}
          variant="neutral"
          describe={describe}
          hint={t("settings.focus.diffHideHint")}
        />
        {pendingRenames.length > 0 && (
          <div>
            <dt className="text-xs font-medium text-on-muted">
              {t("settings.focus.diffRename")}
            </dt>
            <dd className="mt-1 space-y-1">
              {pendingRenames.map((row) => (
                <div
                  key={row.key}
                  className="flex flex-wrap items-center gap-1.5 text-xs"
                >
                  <span className="inline-flex items-center font-medium rounded-md px-2 py-0.5 text-on-secondary bg-surface-raised">
                    {row.current}
                  </span>
                  <ArrowRight size={12} className="text-on-muted shrink-0" />
                  <span className="inline-flex items-center font-medium rounded-md px-2 py-0.5 text-accent-700 bg-accent-50">
                    {row.next}
                  </span>
                </div>
              ))}
            </dd>
          </div>
        )}
        {alreadyNamed.length > 0 && (
          <div>
            <dt className="text-xs font-medium text-on-muted">
              {t("settings.focus.diffRenameAlready")}
            </dt>
            <dd className="mt-1 space-y-1">
              <p className="text-xs text-on-muted">
                {t("settings.focus.diffRenameAlreadyHint")}
              </p>
              {alreadyNamed.map((row) => (
                <div
                  key={row.key}
                  className="flex flex-wrap items-center text-xs"
                >
                  <span className="inline-flex items-center font-medium rounded-md px-2 py-0.5 text-accent-700 bg-accent-50">
                    {row.next}
                  </span>
                </div>
              ))}
            </dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

interface DiffRowProps {
  label: string;
  items: string[];
  variant: "remove" | "neutral";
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
    variant === "remove"
      ? "text-rose-700 bg-rose-50"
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
