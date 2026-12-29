import { useTranslation } from "react-i18next";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { QueryFailure } from "@/components/ui/QueryResult";
import { useModules } from "@/contexts/ModulesContext";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { moduleRegistry } from "@/lib/moduleRegistry";

/**
 * The member's own choice of the whole app or one module that can stand alone,
 * saved as it is made. Not offered while the organization shows one module, or
 * with no module to choose.
 */
export function PersonalFocusCard() {
  const { t } = useTranslation("common");
  const {
    enabledModules,
    focusModule,
    focusIsPersonal,
    focusStatus = "ready",
    refreshFocus,
    personal,
  } = useModules();
  const modules = moduleRegistry.getStandaloneModules(enabledModules);

  if (!personal || focusStatus === "loading") return null;
  if (modules.length === 0 || (focusModule && !focusIsPersonal)) return null;

  const value = modules.some((mod) => mod.name === personal.chosen)
    ? personal.chosen
    : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings.profile.focus.title")}</CardTitle>
        <CardDescription>{t("settings.profile.focus.hint")}</CardDescription>
      </CardHeader>
      <CardContent>
        {focusStatus === "failed" || personal.chosen === undefined ? (
          <QueryFailure
            error={personal.error}
            message={t("settings.profile.focus.loadFailed")}
            onRetry={() => void refreshFocus?.()}
          />
        ) : (
          <NativeSelect
            id="profile-focus"
            label={t("settings.profile.focus.label")}
            value={value ?? ""}
            disabled={personal.saving}
            onChange={(e) => personal.choose(e.target.value || null)}
            wrapperClassName="sm:max-w-md"
          >
            <option value="">{t("settings.profile.focus.wholeApp")}</option>
            {modules.map((mod) => (
              <option key={mod.name} value={mod.name}>
                {mod.launcher
                  ? makeTDynamic(t)(mod.launcher.displayName)
                  : mod.name}
              </option>
            ))}
          </NativeSelect>
        )}
      </CardContent>
    </Card>
  );
}
