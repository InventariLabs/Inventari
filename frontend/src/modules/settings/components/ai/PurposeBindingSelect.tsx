import { useTranslation } from "react-i18next";
import { useMemo } from "react";
import { Link } from "react-router-dom";

import { Badge } from "@/components/ui/Badge";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { useHasPermission } from "@/hooks/useHasPermission";
import { useModuleLabels } from "@/hooks/useModuleLabels";
import { cn } from "@/lib/utils";
import {
  getProviderDescriptor,
  providerName,
} from "@/modules/settings/components/ai/providers";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { useSetAiBinding } from "@/modules/settings/hooks/useAiConnections";
import type { AiConnection, AiPurpose } from "@/types/ai";

/** Letters and digits only, so "MiniMax-M3" and "minimax m3" compare equal. */
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * One connection, named so it can be told from the others.
 *
 * The connection's own name always stays, being unique in the organization. The
 * provider joins it only when the name does not already say it, and the model
 * only when it is not the name written differently.
 */
function optionLabel(
  connection: AiConnection,
  t: (key: string) => string,
): string {
  const meta = getProviderDescriptor(connection.provider);
  const provider = meta && providerName(meta, t);
  const name = connection.name;
  const model = connection.model_name ?? "";

  const parts: string[] = [];
  if (provider && !squash(name).includes(squash(provider)))
    parts.push(provider);
  parts.push(name);
  if (model && squash(model) !== squash(name)) parts.push(model);
  return parts.join(" · ");
}

interface PurposeBindingSelectProps {
  purpose: AiPurpose;
  connections: AiConnection[];
  /** False when the module that declared this purpose is switched off. */
  available?: boolean;
  /**
   * Whether to print the owning module beside the purpose name. The global AI
   * screen lists purposes of several modules; a module's own page would repeat
   * its name.
   */
  showOwnerModule?: boolean;
}

export function PurposeBindingSelect({
  purpose,
  connections,
  available = true,
  showOwnerModule = true,
}: PurposeBindingSelectProps) {
  const { t } = useTranslation("modules");
  const moduleLabels = useModuleLabels();
  // The endpoint checks `org:settings:write`. Without it the select must not
  // offer a choice that would be refused.
  const canWriteBinding = useHasPermission("org:settings:write");
  const setBinding = useSetAiBinding(t("config.bindingFailed"));

  const declared = useMemo(
    () =>
      connections.filter((c) => c.capabilities?.includes(purpose.capability)),
    [connections, purpose.capability],
  );

  // The backend refuses to hand out a connection whose test for this capability
  // failed, so it is not offered.
  const failed = useMemo(
    () =>
      declared.filter(
        (c) => c.capability_checks?.[purpose.capability]?.ok === false,
      ),
    [declared, purpose.capability],
  );
  const eligible = useMemo(
    () => declared.filter((c) => !failed.includes(c)),
    [declared, failed],
  );

  // The org's current choice is always on the list, even after a failed test:
  // otherwise the browser renders "Not configured" as already chosen, no change
  // event can fire, and the binding cannot be removed nor the connection
  // deleted.
  const options = useMemo(() => {
    const bound = connections.find((c) => c.id === purpose.bound_connection_id);
    if (!bound || eligible.includes(bound)) return eligible;
    return [...eligible, bound];
  }, [connections, purpose.bound_connection_id, eligible]);

  // Nothing chosen, yet the purpose runs on the server's default model. The
  // empty option always names that default, because choosing it lands there.
  const servedByServerDefault =
    purpose.bound_connection_id == null && purpose.server_default;
  const canPick = canWriteBinding && eligible.length > 0;
  // The link to the screen that creates a connection: always when nothing runs,
  // and under the server default for a reader who may bind what they create.
  const offerSetUp =
    eligible.length === 0 && (!servedByServerDefault || canWriteBinding);

  const handleChange = (value: string) => {
    setBinding.mutate({
      purpose_key: purpose.key,
      connection_id: value === "" ? null : value,
    });
  };

  return (
    <div className="grid grid-rows-subgrid row-span-3 gap-y-1.5 space-y-0">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-on-muted uppercase max-md:normal-case max-md:tracking-normal tracking-wide">
        {t(purpose.label_key, { defaultValue: purpose.key })}
        {/* Which module asked for this: two purposes phrased alike would
            otherwise not be told apart. */}
        {/* No opacity on this 12px label: /80 gave 3.18:1, under AA
            (UI_GUIDELINES §6). */}
        {showOwnerModule && (
          <span className="normal-case font-medium text-on-muted">
            {
              moduleLabels({
                name: purpose.owner_module,
                display_name: purpose.owner_module,
                description: "",
              }).name
            }
          </span>
        )}
        {!available && (
          <Badge variant="secondary">{t("config.purposeUnavailable")}</Badge>
        )}
      </p>
      <p className="text-xs text-on-muted">
        {t(purpose.description_key, { defaultValue: "" })}
      </p>
      <div className="space-y-1.5">
        <NativeSelect
          aria-label={t(purpose.label_key, { defaultValue: purpose.key })}
          value={purpose.bound_connection_id ?? ""}
          onChange={(e) => handleChange(e.target.value)}
          disabled={setBinding.isPending || !available || !canWriteBinding}
        >
          <option value="">
            {purpose.server_default
              ? t("config.serverDefaultOption")
              : t("config.noBinding")}
          </option>
          {options.map((connection) => (
            <option key={connection.id} value={connection.id}>
              {optionLabel(connection, makeTDynamic(t))}
            </option>
          ))}
        </NativeSelect>
        {available && !canWriteBinding && (
          <p className="text-xs text-on-muted">
            {t("common:access.readOnlyHint")}
          </p>
        )}
        {!available && (
          <p className="text-xs text-on-muted">
            {t("config.purposeUnavailableHint", {
              module: moduleLabels({
                name: purpose.owner_module,
                display_name: purpose.owner_module,
                description: "",
              }).name,
            })}
          </p>
        )}
        {available && failed.length > 0 && (
          // Dropping it silently would contradict the Connections screen, which
          // still lists it.
          <p className="text-xs text-on-warning">
            {t("config.connectionFailedCapability", {
              names: failed.map((c) => c.name).join(", "),
              capability: t(`config.capability.${purpose.capability}`),
            })}
          </p>
        )}
        {available && servedByServerDefault && (
          <p className="text-xs text-on-muted">
            {canPick
              ? t("config.serverDefaultHint")
              : t("config.serverDefaultOnly")}
          </p>
        )}
        {available && offerSetUp && (
          <p
            className={cn(
              "text-xs",
              servedByServerDefault ? "text-on-muted" : "text-on-warning",
            )}
          >
            {t("config.noEligibleConnections", {
              capability: t(`config.capability.${purpose.capability}`),
            })}{" "}
            <Link
              to="/settings/ai"
              className="inline-flex min-h-6 items-center font-semibold underline underline-offset-2 hover:no-underline"
            >
              {t("config.noEligibleConnectionsCta")}
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}
