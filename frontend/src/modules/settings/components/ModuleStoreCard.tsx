import { useModuleLabels } from "@/hooks/useModuleLabels";
import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { AlertTriangle, Check } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import Button, { buttonVariants } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DynamicIcon } from "@/components/ui/DynamicIcon";
import { moduleRegistry, resolveModuleTarget } from "@/lib/moduleRegistry";
import { PhoneListRow } from "@/module-sdk";
import { cn } from "@/lib/utils";
import type { ModuleInfo } from "@/types";

interface ModuleStoreCardProps {
  module: ModuleInfo;
  isEnabled: boolean;
  isBusy: boolean;
  /**
   * The required modules that are not switched on here, named as their cards
   * name them; empty when nothing is missing.
   */
  missingRequirementNames: string;
  /** Declared companions that are not switched on here, named likewise. */
  missingCompanionNames: string;
  onToggle: () => void;
}

/** What the registry writes as the author of a module that came with the tree. */
const CORE_TEAM_AUTHOR = "Core Team";

/** What a verified signature lets the card say, by whose key made it. */
const SIGNER_LINES = {
  inventari: { line: "appStore.certified", hint: "appStore.certifiedHint" },
  inventari_withdrawn: {
    line: "appStore.certificationWithdrawn",
    hint: "appStore.certificationWithdrawnHint",
  },
  operator: { line: "appStore.signedBy", hint: "appStore.signedByHint" },
} as const;

/**
 * The manifest facts under the description, and who vouches for them.
 *
 * The author and the licence come from the package's own `module.yaml`, so
 * alone they are the package vouching for itself. A signature covers that file,
 * so a verified install names whose key it is and an unsigned one says these are
 * the package's own words. "Certified" is only ever the server's finding. A module of this repository claims neither.
 */
function ModuleMetaLine({
  version,
  author,
  license,
  signatureStatus,
  signedBy,
  authority,
}: {
  version?: string;
  author?: string | null;
  license?: string | null;
  signatureStatus?: "verified" | "unsigned" | null;
  signedBy?: string | null;
  authority?: ModuleInfo["signature_authority"];
}) {
  const { t } = useTranslation("common");
  // "Core Team" is a value the registry stamps, not a name, so it is
  // translated.
  const shownAuthor =
    author === CORE_TEAM_AUTHOR && !signatureStatus
      ? t("appStore.coreTeam")
      : author;
  const identity = [shownAuthor, license].filter(Boolean).join(" · ");
  const declared = signatureStatus === "unsigned" && identity;
  const parts = [
    version && `v${version}`,
    declared ? `${t("appStore.declaredPrefix")} ${identity}` : identity,
  ].filter(Boolean);
  if (parts.length === 0 && !signatureStatus) return null;
  return (
    <>
      {parts.length > 0 && (
        <p className="text-[10px] text-on-secondary mt-1 font-mono truncate">
          {parts.join(" · ")}
        </p>
      )}
      {signedBy && authority && (
        <p
          className={cn(
            "text-[10px] mt-0.5",
            authority === "inventari_withdrawn"
              ? "text-on-warning"
              : "text-on-secondary truncate",
          )}
          title={t(SIGNER_LINES[authority].hint, { key: signedBy })}
        >
          {t(SIGNER_LINES[authority].line, { key: signedBy })}
        </p>
      )}
      {signatureStatus === "unsigned" && (
        <p
          className="text-[10px] text-on-warning mt-0.5"
          title={t("appStore.unsignedPackageHint")}
        >
          {t("appStore.unsignedPackage")}
        </p>
      )}
    </>
  );
}

/**
 * The module's project page, if the author declared one. The hostname is the
 * link text, so it shows where the link goes. Anything but an HTTP(S) URL shows
 * nothing: a `javascript:` href must not come from third-party package
 * metadata.
 */
function ModuleHomepageLink({ homepage }: { homepage?: string | null }) {
  if (!homepage) return null;
  let href: URL;
  try {
    href = new URL(homepage);
  } catch {
    return null;
  }
  if (href.protocol !== "https:" && href.protocol !== "http:") return null;
  return (
    <a
      href={href.href}
      target="_blank"
      rel="noreferrer"
      className="flex min-h-touch items-center text-[10px] text-primary-700 dark:text-primary-500 hover:underline sm:min-h-6"
    >
      <span className="truncate">{href.hostname}</span>
    </a>
  );
}

/**
 * Which trust badge a card wears. "Core" reads as "always on" on this page, so
 * a core module an administrator can switch off (API Keys) is badged official.
 */
function trustLevel(moduleType: string, isAlwaysOn: boolean): string {
  return moduleType === "core" && !isAlwaysOn ? "official" : moduleType;
}

const TRUST_BADGES: Record<string, string> = {
  core: "appStore.trust_core",
  official: "appStore.trust_official",
  cloud: "appStore.trust_cloud",
  community: "appStore.trust_community",
};

/** Every badge that qualifies a module, each only where it has something to say. */
function moduleBadges(
  t: TFunction,
  module: ModuleInfo,
  isEnabled: boolean,
): Record<
  "trust" | "status" | "degraded" | "apiKey" | "screens" | "overrides",
  ReactNode
> {
  const isAlwaysOn = module.is_always_on === true;
  const className = "text-[10px] px-1.5 py-0";
  return {
    // Every known level has its badge, `community` included: beside the other
    // badges, a missing one would read as failed to load.
    trust: module.module_type in TRUST_BADGES && (
      <Badge
        variant={
          trustLevel(module.module_type, isAlwaysOn) === "core"
            ? "default"
            : "secondary"
        }
        className={className}
      >
        {t(TRUST_BADGES[trustLevel(module.module_type, isAlwaysOn)])}
      </Badge>
    ),
    // One status badge on every module, always-on ones included.
    status:
      isEnabled || isAlwaysOn ? (
        <Badge variant="success" className={className}>
          <Check size={8} className="mr-0.5" />
          {isAlwaysOn ? t("appStore.alwaysOn") : t("modules:enabled")}
        </Badge>
      ) : (
        <Badge variant="secondary" className={className}>
          {t("modules:disabled")}
        </Badge>
      ),
    degraded: module.degraded && (
      <Badge variant="warning" className={className}>
        {t("appStore.degraded")}
      </Badge>
    ),
    apiKey: module.requires_api_key && (
      <Badge variant="secondary" className={className}>
        {t("appStore.needsApiKey")}
      </Badge>
    ),
    // Whether the module's screens are on this installation.
    screens:
      module.frontend_state === "headless" ? (
        <Badge variant="secondary" className={className}>
          {t("appStore.noScreens")}
        </Badge>
      ) : (
        module.frontend_state === "incomplete" && (
          <Badge variant="warning" className={className}>
            <AlertTriangle size={8} className="mr-0.5" />
            {t("appStore.screensMissing")}
          </Badge>
        )
      ),
    overrides: moduleRegistry.hasOverrides(module.name) && (
      <Badge variant="warning" className={className}>
        <AlertTriangle size={8} className="mr-0.5" />
        {t("appStore.changesUi")}
      </Badge>
    ),
  };
}

/**
 * The declared resource words in plain language. A word not listed here is
 * shown as written rather than hidden.
 */
const CAPABILITY_LABELS: Record<string, string> = {
  database: "appStore.capability_database",
  filesystem: "appStore.capability_filesystem",
  process: "appStore.capability_process",
  network: "appStore.capability_network",
};

/**
 * The steps of starting a module, in the reader's words.
 *
 * `GET /modules/available` names the failed steps only to an administrator, who
 * can act on the log.
 */
const DEGRADED_PART_LABELS: Record<string, string> = {
  routes: "appStore.degradedPartRoutes",
  contributions: "appStore.degradedPartContributions",
  startup: "appStore.degradedPartStartup",
  ready: "appStore.degradedPartReady",
};

/**
 * What a module that did not fully start stops doing.
 *
 * A module may give a sentence per failed step (`degradedHintByPart`) and one
 * for a reader the API withholds the steps from (`degradedHint`). A failed step
 * without a sentence is named; without steps or a sentence of the module's, the
 * general one stays.
 */
function DegradedNotice({ module }: { module: ModuleInfo }) {
  const { t } = useTranslation(["common", "modules"]);
  // i18n-keys: nutrition
  const byPart = t(`modules:modules.${module.name}.degradedHintByPart`, {
    returnObjects: true,
    defaultValue: {},
  }) as unknown;
  const partHints: Record<string, string> =
    byPart !== null && typeof byPart === "object"
      ? (byPart as Record<string, string>)
      : {};
  const explained: string[] = [];
  const unexplained: string[] = [];
  for (const part of module.degraded_parts ?? []) {
    // A step this build does not know is left out rather than shown as the
    // server's identifier.
    if (!(part in DEGRADED_PART_LABELS)) continue;
    const hint = partHints[part];
    if (typeof hint === "string" && hint) {
      if (!explained.includes(hint)) explained.push(hint);
    } else {
      unexplained.push(t(DEGRADED_PART_LABELS[part]));
    }
  }
  // i18n-keys: nutrition
  const moduleHint = t(`modules:modules.${module.name}.degradedHint`, {
    defaultValue: "",
  });

  let text: string;
  if (unexplained.length > 0) {
    const named = t("appStore.degradedHintAdmin", {
      parts: unexplained.join(", "),
    });
    text = explained.length > 0 ? `${explained.join(" ")} ${named}` : named;
  } else if (explained.length > 1 && moduleHint) {
    // The module's own sentence covers several steps, where theirs in a row
    // would repeat themselves.
    text = `${moduleHint} ${t("appStore.degradedAdvice")}`;
  } else if (explained.length > 0) {
    text = `${explained.join(" ")} ${t("appStore.degradedAdvice")}`;
  } else if (moduleHint) {
    text = `${moduleHint} ${t("appStore.degradedAdvice")}`;
  } else {
    text = t("appStore.degradedHint");
  }
  return <p className="text-xs text-on-warning mt-1 leading-snug">{text}</p>;
}

/**
 * What the module declares it needs: information for the operator, not a
 * boundary.
 */
function CapabilitiesLine({ capabilities }: { capabilities?: string[] }) {
  const { t } = useTranslation("common");
  if (!capabilities || capabilities.length === 0) return null;
  const list = capabilities
    .map((c) => (c in CAPABILITY_LABELS ? t(CAPABILITY_LABELS[c]) : c))
    .join(", ");
  return (
    <p className="text-[10px] text-on-secondary mt-0.5 break-words">
      {t("appStore.capabilities", { list })}
    </p>
  );
}

/** The module's picture on its own colour. */
function ModuleIcon({
  module,
  className,
}: {
  module: ModuleInfo;
  className?: string;
}) {
  const color =
    moduleRegistry.getModule(module.name)?.launcher?.color ?? "bg-primary-500";
  return (
    <div
      className={cn(
        "w-11 h-11 rounded-xl flex items-center justify-center shrink-0",
        color,
        className,
      )}
      aria-hidden="true"
    >
      {/* From the manifest, so a module without a launcher tile has an icon
          too. An unknown name resolves to a package, never an empty square. */}
      <DynamicIcon
        name={module.icon || "box"}
        size={22}
        className="text-white"
        strokeWidth={2}
      />
    </div>
  );
}

/** What to know about a module before switching it on or off. */
function ModuleFacts({
  module,
  isEnabled,
  missingCompanionNames,
}: Pick<
  ModuleStoreCardProps,
  "module" | "isEnabled" | "missingCompanionNames"
>) {
  const { t } = useTranslation(["common", "modules"]);
  const isAlwaysOn = module.is_always_on === true;
  const hasOverrides = moduleRegistry.hasOverrides(module.name);
  return (
    <>
      {/* These belong before the decision to switch a module on. */}
      {module.degraded && <DegradedNotice module={module} />}
      {module.requires_api_key && (
        <p className="text-xs text-on-secondary mt-1 leading-snug">
          {t("appStore.needsApiKeyHint")}
        </p>
      )}
      {module.frontend_state === "headless" && (
        <p className="text-xs text-on-secondary mt-1 leading-snug">
          {t("appStore.noScreensHint")}
        </p>
      )}
      {module.frontend_state === "incomplete" && (
        <p className="text-xs text-on-warning mt-1 leading-snug">
          {t("appStore.screensMissingHint")}
        </p>
      )}
      {/* An override only takes effect while the module is on. */}
      {hasOverrides && (
        <p className="text-xs text-on-warning mt-1 leading-snug">
          {isEnabled
            ? t("appStore.changesUiHint")
            : t("appStore.changesUiHintOff")}
        </p>
      )}
      {/* A missing companion never blocks enabling and is no fault, so the
          sentence is the same whether the module is on or off. */}
      {!isAlwaysOn && missingCompanionNames && (
        <p className="text-xs text-on-warning mt-1 leading-snug">
          {t("appStore.optionalCompanionsHint", {
            names: missingCompanionNames,
          })}
        </p>
      )}
      <ModuleMetaLine
        version={module.version}
        author={module.author}
        license={module.license}
        signatureStatus={module.signature_status}
        signedBy={module.signed_by}
        authority={module.signature_authority}
      />
      <CapabilitiesLine capabilities={module.capabilities} />
      <ModuleHomepageLink homepage={module.homepage} />
    </>
  );
}

/** The switch, and what stands in its way. */
function ModuleSwitch({
  module,
  isEnabled,
  isBusy,
  missingRequirementNames,
  onToggle,
}: Omit<ModuleStoreCardProps, "missingCompanionNames">) {
  const { t } = useTranslation(["common", "modules"]);
  const isAlwaysOn = module.is_always_on === true;
  const screen = isEnabled && !isAlwaysOn ? moduleScreen(module.name) : null;
  const displayName = t(`modules.${module.name}.name`, {
    ns: "modules",
    defaultValue: module.display_name,
  });
  return (
    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
      {/* A requirement does block it. The sentence sits beside the button,
          because on a phone the content above can be a screen away. */}
      {!isEnabled && !isAlwaysOn && missingRequirementNames && (
        <p className="text-xs text-on-warning leading-snug sm:mr-auto">
          {t("appStore.requiresHint", { names: missingRequirementNames })}
        </p>
      )}
      {screen && (
        <Link
          to={screen}
          className={buttonVariants({ variant: "primary", size: "sm" })}
          aria-label={t("appStore.openNamed", { name: displayName })}
        >
          {t("appStore.open")}
        </Link>
      )}
      {isAlwaysOn ? (
        <p className="text-xs text-on-secondary leading-snug text-right">
          {t("appStore.alwaysOnHint")}
        </p>
      ) : (
        <Button
          variant={isEnabled ? "outline" : "primary"}
          size="sm"
          isLoading={isBusy}
          onClick={onToggle}
          aria-label={
            isEnabled
              ? t("appStore.deactivateNamed", { name: displayName })
              : t("appStore.activateNamed", { name: displayName })
          }
        >
          {isEnabled ? t("appStore.deactivate") : t("appStore.activate")}
        </Button>
      )}
    </div>
  );
}

/**
 * The module's first screen: where its tile leads, or its settings section when
 * that is the only one. Null for a module that only adds to other modules'
 * screens, or whose screens are not in this build.
 */
function moduleScreen(moduleName: string): string | null {
  const registered = moduleRegistry.getModule(moduleName);
  if (!registered) return null;
  const target = resolveModuleTarget(registered);
  if (target !== "/") return target;
  const section = registered.settingsSections?.[0];
  return section ? `/settings/${section.path}` : null;
}

/** The id of a module's card, which the store scrolls to after a switch. */
export const moduleCardId = (moduleName: string) => `module-${moduleName}`;

/**
 * One tile in the module store.
 *
 * What it says about the module comes from `GET /modules/available`, not from
 * the launcher tile, which not every module has. The tile supplies only the
 * accent colour.
 */
export default function ModuleStoreCard(props: ModuleStoreCardProps) {
  const { t } = useTranslation(["common", "modules"]);
  const { module, isEnabled } = props;
  const badges = moduleBadges(t, module, isEnabled);

  return (
    // `h-full` and a column layout keep the buttons of neighbouring cards at
    // one height.
    <Card
      id={moduleCardId(module.name)}
      className={cn(
        "flex h-full flex-col p-4 transition-all",
        isEnabled
          ? "border-primary-500/20 bg-primary-500/5 dark:border-primary-500/15 dark:bg-primary-500/10"
          : "border-border bg-surface",
      )}
    >
      <div className="flex flex-1 items-start gap-3">
        <ModuleIcon module={module} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            {/* h2: the shell header carries the page's h1. */}
            <h2 className="font-semibold text-on text-sm leading-tight">
              {t(`modules.${module.name}.name`, {
                ns: "modules",
                defaultValue: module.display_name,
              })}
            </h2>
            {badges.trust}
            {badges.status}
            {badges.degraded}
            {badges.apiKey}
            {badges.screens}
            {badges.overrides}
          </div>

          <p className="text-on-secondary text-xs mt-1 leading-snug">
            {t(`modules.${module.name}.description`, {
              ns: "modules",
              defaultValue: module.description,
            })}
          </p>
          <ModuleFacts {...props} />
        </div>
      </div>
      <ModuleSwitch {...props} />
    </Card>
  );
}

/**
 * One module in a phone's list. The closed row says what it is, whether it is
 * on and what is wrong with it; the open one holds the rest and the switch.
 */
export function ModulePhoneRow({
  expanded,
  onOpen,
  ...props
}: ModuleStoreCardProps & { expanded: boolean; onOpen: () => void }) {
  const { t } = useTranslation(["common", "modules"]);
  const { module, isEnabled } = props;
  const label = useModuleLabels()(module);
  const badges = moduleBadges(t, module, isEnabled);
  const isCommunity = module.module_type === "community";
  return (
    <PhoneListRow
      id={moduleCardId(module.name)}
      leading={<ModuleIcon module={module} className="h-9 w-9 self-center" />}
      title={label.name}
      onOpen={onOpen}
      expanded={expanded}
      badges={
        <>
          {badges.status}
          {badges.degraded}
          {badges.screens}
          {isCommunity && badges.trust}
        </>
      }
      panel={
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {!isCommunity && badges.trust}
            {badges.apiKey}
            {badges.overrides}
          </div>
          <ModuleFacts {...props} />
          <ModuleSwitch {...props} />
        </>
      }
    >
      <p
        className={cn("mt-0.5 text-xs text-on-muted", !expanded && "truncate")}
      >
        {label.description}
      </p>
    </PhoneListRow>
  );
}
