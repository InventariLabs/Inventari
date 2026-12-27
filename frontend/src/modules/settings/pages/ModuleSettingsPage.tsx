import { useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { StaleRecordNotice } from "@/components/ui/QueryResult";
import { useTranslation } from "react-i18next";
import { PlugZap, Settings, ShieldAlert, SearchX } from "lucide-react";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { useModuleLabels } from "@/hooks/useModuleLabels";
import { useModules } from "@/contexts/ModulesContext";
import { useModuleSettings } from "@/modules/settings/hooks/useModuleSettings";
import { ModuleSettingsForm } from "@/modules/settings/components/ModuleSettingsForm";
import LoadingSpinner from "@/components/LoadingSpinner";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { apiErrorStatus } from "@/lib/errors";

/**
 * The generic, schema-driven settings screen. Mounted at
 * `/settings/modules/:name` and, via a module manifest's `settingsSections`,
 * under the module's own static settings path — pass `moduleName` there,
 * because a static route carries no `:name` param.
 */
export default function ModuleSettingsPage({
  moduleName,
}: {
  moduleName?: string;
} = {}) {
  const params = useParams<{ name: string }>();
  const name = moduleName ?? params.name;
  const { t } = useTranslation("common");
  const { setHeader } = useModulePageHeader();
  const { data, isLoading, error, refetch, isFetching } =
    useModuleSettings(name);
  const modules = useModules();
  // Its settings are read by nothing, and its own screens are not registered.
  // A list still loading, or not read, says nothing either way.
  const switchedOff =
    !!name &&
    !modules.isLoading &&
    !modules.modulesError &&
    !modules.enabledModules.includes(name);

  // The header shows the module's translated name. The identifier stands in
  // only for a module the API answered for: until then it is whatever the
  // address says.
  const moduleDef = name ? moduleRegistry.getModule(name) : undefined;
  const moduleLabel = useModuleLabels();
  const labels = name
    ? moduleLabel({ name, display_name: name, description: "" })
    : null;
  const displayName =
    labels?.name && labels.name !== name
      ? labels.name
      : moduleDef?.launcher
        ? makeTDynamic(t)(moduleDef.launcher.displayName)
        : data
          ? name
          : t("settings.moduleSettings.open");
  const description = labels?.description === name ? "" : labels?.description;

  // The shell's header is the only title on this screen, and the space goes to
  // describing this module rather than repeating the page's name.
  useEffect(() => {
    if (!name) return;
    setHeader({
      title: displayName,
      subtitle: description || undefined,
      backTo: "/apps",
    });
    return () => setHeader({});
  }, [name, displayName, description, setHeader]);

  if (!name) {
    return (
      <EmptyState
        title={t("settings.moduleSettings.noName", "Missing module name")}
        description={t("settings.moduleSettings.noNameHint")}
      />
    );
  }

  if (isLoading) {
    return <LoadingSpinner />;
  }

  const storeCard = `/apps?module=${encodeURIComponent(name)}`;
  const storeLink = (to = "/apps") => (
    <Link
      to={to}
      className="inline-flex items-center justify-center h-control md:h-10 px-4 rounded-lg bg-primary-700 dark:bg-primary-800 text-white text-sm font-medium hover:bg-primary-800 dark:hover:bg-primary-900"
    >
      {t("settings.modules.openAppStore", "Open Modules")}
    </Link>
  );

  if (!data) {
    // No permission, no such module and a failed request each call for a
    // different next step, so the status decides which sentence is shown.
    const status = apiErrorStatus(error);

    if (status === 403) {
      return (
        <EmptyState
          icon={ShieldAlert}
          title={t("settings.moduleSettings.forbidden")}
          description={t("settings.moduleSettings.forbiddenHint")}
        />
      );
    }

    if (status === 404) {
      return (
        <EmptyState
          icon={SearchX}
          title={t("settings.moduleSettings.unknownModule")}
          description={t("settings.moduleSettings.unknownModuleHint")}
          primaryAction={storeLink()}
        />
      );
    }

    return (
      <EmptyState
        icon={Settings}
        title={t(
          "settings.moduleSettings.loadFailed",
          "Could not load settings",
        )}
        description={t("settings.moduleSettings.loadFailedHint")}
        primaryAction={
          <Button
            variant="outline"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            {t("actions.retry")}
          </Button>
        }
        secondaryAction={storeLink()}
      />
    );
  }

  if (!data.settings_schema) {
    if (switchedOff) {
      return (
        <EmptyState
          icon={PlugZap}
          title={t("notFound.moduleNotEnabled")}
          description={`${t("notFound.moduleNotEnabledDesc", { module: displayName })} ${t("settings.moduleSettings.enableHint")}`}
          primaryAction={storeLink(storeCard)}
        />
      );
    }

    // The landing state for an enabled module this installation knows but
    // that exposes nothing to configure — a registered module whose schema
    // is empty, and an always-on feature (items, locations, categories)
    // whose settings live nowhere. Both must read as "no settings here",
    // not as an error and not as a module the installation lacks.
    return (
      <Card className="p-6">
        <div className="flex items-start gap-3">
          <Settings className="text-on-muted shrink-0 mt-0.5" size={20} />
          <div>
            <h2 className="text-sm md:text-base font-semibold text-on leading-tight md:leading-tight">
              {t(
                "settings.moduleSettings.noSchema",
                "This module has no settings",
              )}
            </h2>
            <p className="text-sm text-on-muted mt-1">
              {t(
                "settings.moduleSettings.noSchemaHint",
                "There is nothing to configure on this screen. If the module offers options, you will find them in its own screens.",
              )}
            </p>
          </div>
        </div>
      </Card>
    );
  }

  // No card, no second heading, no bottom link back to where the header's
  // own back arrow already goes.
  return (
    <>
      <StaleRecordNotice
        className="mb-4"
        error={error}
        onRetry={() => void refetch()}
      />
      {switchedOff && (
        <Card className="mb-4 flex items-start gap-3 p-4">
          <PlugZap className="shrink-0 text-on-warning" size={20} aria-hidden />
          <div className="min-w-0 text-sm">
            <h2 className="font-semibold text-on">
              {t("notFound.moduleNotEnabled")}
            </h2>
            <p className="text-on-secondary">
              {t("notFound.moduleNotEnabledDesc", { module: displayName })}{" "}
              {t("settings.moduleSettings.offHint")}
            </p>
            <Link
              to={storeCard}
              className="inline-flex min-h-6 items-center text-on-primary hover:underline"
            >
              {t("notFound.openAppStore")}
            </Link>
          </div>
        </Card>
      )}
      <ModuleSettingsForm
        moduleName={name}
        schema={data.settings_schema}
        initialValues={data.settings}
      />
    </>
  );
}
