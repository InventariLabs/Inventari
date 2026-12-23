import { useState } from "react";
import { useTranslation } from "react-i18next";
import { addDays, addYears } from "date-fns";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { DiscardDraftDialog, useDiscardGuard } from "@/module-sdk";
import { QueryFailure } from "@/components/ui/QueryResult";
import { useApiKeyCapabilities } from "../hooks/useApiKeys";
import { PermissionGroupList } from "@/modules/shared/components/PermissionGroupList";
import { usePermissionLabel } from "@/modules/shared/hooks/permissionLabel";
import {
  permissionGroups,
  type PermissionGroup,
} from "@/modules/shared/lib/permissionGroups";
import { scopeLabel } from "../scopes";
import type { ApiKeyCapabilities } from "../types";
import ApiKeyPermissionList from "./ApiKeyPermissionList";

interface CreateApiKeyModalProps {
  isLoading: boolean;
  onSubmit: (
    name: string,
    expiresAt: string | null,
    scopes: string[],
    permissions: string[],
  ) => void;
  onCancel: () => void;
}

type ExpiryOption = "never" | "30days" | "90days" | "1year";

function computeExpiry(option: ExpiryOption): string | null {
  if (option === "never") return null;
  const now = new Date();
  if (option === "30days") return addDays(now, 30).toISOString();
  if (option === "90days") return addDays(now, 90).toISOString();
  return addYears(now, 1).toISOString();
}

/** What a key of `scope` gets: the scope's permissions the reader may grant. */
function scopePermissions(
  scope: string,
  capabilities: ApiKeyCapabilities,
): string[] {
  const bound =
    capabilities.scopes.find((s) => s.name === scope)?.permissions ?? [];
  return bound.filter((p) => capabilities.grantable.includes(p));
}

/** What the reader may grant, one group per module. */
function grantableGroups(capabilities: ApiKeyCapabilities): PermissionGroup[] {
  const grantable = new Set(capabilities.grantable);
  const offered = capabilities.catalog.filter((p) => grantable.has(p.key));
  const modules = new Set(offered.flatMap((p) => p.module ?? []));
  return permissionGroups({
    system: offered.filter((p) => !p.module),
    modules: [...modules].map((module) => {
      const permissions = offered.filter((p) => p.module === module);
      return {
        module,
        display_name: permissions[0].module_display_name,
        permissions,
      };
    }),
  });
}

/**
 * The permissions an ordinary key will carry, one tick each.
 *
 * Only what the reader may grant is offered — what they hold themselves,
 * minus what no key carries — so the form cannot ask for a key the server
 * would refuse. What no key carries is named underneath, so its absence from
 * the ticks reads as a rule rather than an oversight.
 */
function PermissionPicker({
  capabilities,
  chosen,
  onSet,
}: {
  capabilities: ApiKeyCapabilities;
  chosen: Set<string>;
  onSet: (permissions: string[], on: boolean) => void;
}) {
  const { t } = useTranslation("api_keys");
  const label = usePermissionLabel(capabilities.catalog);
  return (
    <div className="space-y-3">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-on">
          {t("form.permissions")}
        </legend>
        <p className="text-xs text-on-muted">{t("form.permissionsHint")}</p>
        <p className="text-xs text-on-muted">{t("form.readOnlyHint")}</p>
        <PermissionGroupList
          groups={grantableGroups(capabilities)}
          granted={chosen}
          onToggle={(key) => onSet([key], !chosen.has(key))}
          onToggleAll={onSet}
          labelOf={(permission) => label(permission.key)}
        />
      </fieldset>
      <div className="space-y-2">
        <h3 className="text-sm font-medium text-on">
          {t("capabilities.withheldTitle")}
        </h3>
        <ApiKeyPermissionList
          permissions={capabilities.withheld_permissions}
          catalog={capabilities.catalog}
          withheld
        />
      </div>
    </div>
  );
}

/**
 * What a key of the chosen scope can do, said inside the sheet.
 *
 * A scope this screen was not written for still says what a scope means
 * rather than nothing, and lists the permissions it is bound to.
 */
function ScopeExplanation({
  scope,
  capabilities,
}: {
  scope: string;
  capabilities: ApiKeyCapabilities;
}) {
  const { t } = useTranslation("api_keys");
  return (
    <div
      aria-live="polite"
      className="rounded-lg border border-border bg-surface-raised p-3 space-y-3"
    >
      <p className="text-sm text-on-secondary">
        {scope === "printing"
          ? t("form.scopeExplain.printing")
          : t("form.scopeExplain.other", { scope: scopeLabel(scope, t) })}
      </p>
      <ApiKeyPermissionList
        permissions={scopePermissions(scope, capabilities)}
        catalog={capabilities.catalog}
      />
    </div>
  );
}

export default function CreateApiKeyModal({
  isLoading,
  onSubmit,
  onCancel,
}: CreateApiKeyModalProps) {
  const { t } = useTranslation(["api_keys", "common"]);
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState<ExpiryOption>("never");
  // "" is an ordinary key — the default, so a key issued without touching the
  // scope field is the kind every key was before scopes existed.
  const [scope, setScope] = useState("");
  // `null` until the reader ticks something: until then the ticks show the
  // default set, read off the server once it has answered.
  const [picked, setPicked] = useState<Set<string> | null>(null);
  // Anything the reader has set — a name, an expiry, a scope, a ticked
  // permission — is work: the key is issued once and cannot be reopened.
  const discard = useDiscardGuard(
    name.trim() !== "" || expiry !== "never" || scope !== "" || picked !== null,
    onCancel,
    t("form.title"),
  );
  const capabilitiesQuery = useApiKeyCapabilities();
  const capabilities = capabilitiesQuery.data;
  const scopes = capabilities?.scopes ?? [];

  const chosen =
    picked ??
    new Set(
      (capabilities?.default_permissions ?? []).filter((p) =>
        capabilities?.grantable.includes(p),
      ),
    );
  const permissions = !capabilities
    ? []
    : scope
      ? scopePermissions(scope, capabilities)
      : [...chosen].sort();

  const setPermissions = (keys: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const key of keys) {
      if (on) next.add(key);
      else next.delete(key);
    }
    setPicked(next);
  };

  // Not before the server has said what may be granted: a key issued blind
  // would carry whatever the default happens to be.
  const canSubmit = !!name.trim() && !!capabilities && permissions.length > 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    onSubmit(
      name.trim(),
      computeExpiry(expiry),
      scope ? [scope] : [],
      permissions,
    );
  };

  return (
    <Sheet open onClose={discard.requestClose} aria-label={t("form.title")}>
      {/* Outside the scrolling body: with the permission list open the form
          is taller than the sheet, and its name and the way out stay. */}
      <SheetHeader title={t("form.title")} onClose={discard.requestClose} />
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
        <SheetBody className="space-y-4 p-5">
          <Input
            id="api-key-name"
            label={t("common:form.name")}
            placeholder={t("form.namePlaceholder")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
          />

          {/* `label` on the control: the loose <label> above it had no
              `htmlFor`, so the only list on this form was nameless. */}
          <NativeSelect
            label={t("form.expiration")}
            value={expiry}
            onChange={(e) => setExpiry(e.target.value as ExpiryOption)}
            // Under the box, not inside the option: a closed list shows one
            // line, and on a phone the sentence was cut mid-word.
            description={
              expiry === "never" ? t("form.expirationNeverHint") : undefined
            }
          >
            <option value="never">{t("form.expirationOptions.never")}</option>
            <option value="30days">{t("form.expirationOptions.30days")}</option>
            <option value="90days">{t("form.expirationOptions.90days")}</option>
            <option value="1year">{t("form.expirationOptions.1year")}</option>
          </NativeSelect>

          {/* Without the server's answer the sheet cannot say what a key
              may carry, so it says that, offers to read again, and issues
              nothing in the meantime. */}
          {capabilitiesQuery.isError && (
            <QueryFailure
              error={capabilitiesQuery.error}
              onRetry={() => void capabilitiesQuery.refetch()}
              message={t("form.scopesLoadFailed")}
            />
          )}

          {scopes.length > 0 && (
            <NativeSelect
              label={t("form.scope")}
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="">{t("form.scopeOptions.everything")}</option>
              {scopes.map(({ name: scopeName }) => (
                <option key={scopeName} value={scopeName}>
                  {scopeLabel(scopeName, t)}
                </option>
              ))}
            </NativeSelect>
          )}

          {capabilities &&
            (scope ? (
              <ScopeExplanation scope={scope} capabilities={capabilities} />
            ) : (
              <PermissionPicker
                capabilities={capabilities}
                chosen={chosen}
                onSet={setPermissions}
              />
            ))}
        </SheetBody>

        <SheetFooter>
          <SheetActions>
            <Button
              type="button"
              variant="outline"
              onClick={discard.requestClose}
            >
              {t("common:form.cancel")}
            </Button>
            <Button
              type="submit"
              className="whitespace-nowrap"
              isLoading={isLoading}
              disabled={!canSubmit}
            >
              {t("form.generate")}
            </Button>
          </SheetActions>
        </SheetFooter>
      </form>
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}
