import { useTranslation } from "react-i18next";

import { Checkbox } from "@/components/ui/Checkbox";
import { DynamicIcon } from "@/components/ui/DynamicIcon";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryFailure } from "@/components/ui/QueryResult";
import { useModuleLabels } from "@/hooks/useModuleLabels";
import { missingRequirements } from "@/module-sdk";
import { cn } from "@/lib/utils";
import { useAvailableModules } from "@/modules/settings/hooks/useModules";
import type { ModuleInfo, ProductProfile } from "@/types";

interface ModuleChoiceStepProps {
  profile: ProductProfile;
  selected: string[];
  /**
   * What the organization runs already. Setup keeps one the mode does not offer, with
   * whatever it requires.
   */
  enabledModules: string[] | undefined;
  onChange: (selected: string[]) => void;
}

/**
 * The second onboarding step: what the chosen mode starts with. Some modules (sales,
 * production, API keys) belong to no profile, and are offered here instead of being
 * left for Settings.
 *
 * Rows are the mode's own modules, then what it offers. The always-on ones are left
 * out: they cannot be unticked.
 *
 * A row another ticked one requires stays on while that one is ticked, and says which:
 * the server refuses to switch it off too. Ticking a module ticks what it requires, and
 * the row says so beforehand, because on a phone those rows can be a screen away.
 */
export function ModuleChoiceStep({
  profile,
  selected,
  enabledModules = [],
  onChange,
}: ModuleChoiceStepProps) {
  const { t } = useTranslation("onboarding");
  const moduleLabels = useModuleLabels();
  const {
    data: available,
    isLoading,
    isError,
    error,
    refetch,
  } = useAvailableModules();

  if (isLoading) return <LoadingSpinner />;
  // No rows would read as "this mode has nothing to choose" and skip the step.
  if (isError) {
    return <QueryFailure error={error} onRetry={() => void refetch()} />;
  }

  const byName = new Map((available ?? []).map((m) => [m.name, m]));
  const names = [
    ...profile.default_modules,
    ...(profile.suggested_modules ?? []),
  ];
  const rows = [...new Set(names)].flatMap((name) => {
    const module = byName.get(name);
    return module && !module.is_always_on ? [module] : [];
  });

  if (rows.length === 0) return null;

  const running = [
    ...selected,
    ...enabledModules.filter((name) => !names.includes(name)),
  ];
  const missingFor = (module: ModuleInfo) =>
    missingRequirements(module.requires, byName, (name) =>
      running.includes(name),
    );
  const holdersOf = (module: ModuleInfo) =>
    running.flatMap((name) => {
      const holder = byName.get(name);
      return holder?.requires?.includes(module.name) ? [holder] : [];
    });
  const listed = (modules: ModuleInfo[]) =>
    modules.map((module) => moduleLabels(module).name).join(", ");

  const toggle = (module: ModuleInfo) =>
    onChange(
      selected.includes(module.name)
        ? selected.filter((name) => name !== module.name)
        : [
            ...selected,
            ...missingFor(module).map((required) => required.name),
            module.name,
          ],
    );

  return (
    <div className="w-full max-w-2xl">
      <ul className="divide-y divide-border rounded-xl border border-border bg-surface-card">
        {rows.map((module) => {
          const isOn = selected.includes(module.name);
          const labels = moduleLabels(module);
          const holders = isOn ? listed(holdersOf(module)) : "";
          const brings = isOn ? "" : listed(missingFor(module));
          return (
            <li key={module.name}>
              <label
                htmlFor={`onboarding-module-${module.name}`}
                className={cn(
                  "flex items-start gap-3 p-4",
                  !holders && "cursor-pointer",
                )}
              >
                <Checkbox
                  id={`onboarding-module-${module.name}`}
                  className="mt-0.5 shrink-0"
                  checked={isOn}
                  disabled={holders !== ""}
                  onChange={() => toggle(module)}
                />
                <DynamicIcon
                  name={module.icon || "Box"}
                  size={18}
                  className={cn(
                    "mt-0.5 shrink-0",
                    isOn ? "text-primary-600" : "text-on-muted",
                  )}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-on">
                    {labels.name}
                  </span>
                  <span className="mt-0.5 block text-sm text-on-secondary leading-snug">
                    {labels.description}
                  </span>
                  {(holders || brings) && (
                    <span className="mt-1 block text-xs text-on">
                      {holders
                        ? t("moduleChoiceNeededBy", { names: holders })
                        : t("moduleChoiceBrings", { names: brings })}
                    </span>
                  )}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-on-muted">{t("moduleChoiceFooter")}</p>
    </div>
  );
}
