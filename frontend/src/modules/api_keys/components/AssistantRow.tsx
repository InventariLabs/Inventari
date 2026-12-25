import { Bot } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { formatDate } from "@/utils/formatters";
import { usePermissionLabel } from "@/modules/shared/hooks/permissionLabel";
import { builtinRoleAccess } from "@/modules/settings/memberRoleAccess";
import { useApiKeyCapabilities } from "../hooks/useApiKeys";
import type {
  ApiKey,
  Assistant,
  AssistantChoices,
  AssistantRole,
} from "../types";
import { ApiKeyBadges } from "./ApiKeyBadges";
import AssistantRoleSelect from "./AssistantRoleSelect";

interface AssistantRowProps {
  assistant: Assistant;
  choices?: AssistantChoices;
  busy: boolean;
  onRole: (role: AssistantRole) => void;
  onRename: () => void;
  onSwitch: () => void;
  onNewKey: () => void;
  onReplaceKey: (key: ApiKey) => void;
  onRevokeKey: (key: ApiKey) => void;
}

/** One assistant: what it may do, its keys, and the switch that stops it. */
export default function AssistantRow({
  assistant,
  choices,
  busy,
  onRole,
  onRename,
  onSwitch,
  onNewKey,
  onReplaceKey,
  onRevokeKey,
}: AssistantRowProps) {
  const { t } = useTranslation(["api_keys", "common"]);
  // A built-in level is named with what it amounts to; a custom role by name.
  const level = () => {
    // i18n-keys: viewer | user
    const name = t(
      `common:settings.organization.memberRoles.${assistant.role}`,
    );
    // i18n-keys: readOnly | readWrite
    const access = t(
      `common:settings.organization.memberRoleAccess.${builtinRoleAccess(assistant.role)}`,
    );
    return `${name} · ${access}`;
  };

  return (
    <li
      data-testid="assistant-row"
      className="py-2.5 px-3 rounded-lg space-y-2 hover:bg-surface-raised transition-colors"
    >
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-surface-card text-on-muted border border-border">
            <Bot size={14} />
          </div>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 break-words text-sm font-medium text-on">
                {assistant.name}
              </span>
              {!assistant.is_active && (
                <Badge variant="secondary">{t("assistants.switchedOff")}</Badge>
              )}
            </p>
            <p className="text-xs text-on-muted break-words">
              {assistant.role_id ? assistant.role_name : level()}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1 lg:shrink-0">
          <AssistantRoleSelect
            aria-label={t("assistants.roleOf", { name: assistant.name })}
            wrapperClassName="w-full lg:w-44"
            value={
              assistant.role_id
                ? { role_id: assistant.role_id }
                : { role: assistant.role }
            }
            choices={choices}
            heldRoleName={assistant.role_name}
            disabled={busy || !choices}
            onChange={onRole}
          />
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("assistants.renameNamed", { name: assistant.name })}
            onClick={onRename}
          >
            {t("assistants.rename")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-label={
              assistant.is_active
                ? t("assistants.switchOffNamed", { name: assistant.name })
                : t("assistants.switchOnNamed", { name: assistant.name })
            }
            onClick={onSwitch}
          >
            {assistant.is_active
              ? t("assistants.switchOff")
              : t("assistants.switchOn")}
          </Button>
          {assistant.is_active && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              aria-label={t("assistants.newKeyNamed", { name: assistant.name })}
              onClick={onNewKey}
            >
              {t("assistants.newKey")}
            </Button>
          )}
        </div>
      </div>
      <IgnoredPermissions permissions={assistant.ignored_permissions} />
      <AssistantKeys
        assistant={assistant}
        onReplace={onReplaceKey}
        onRevoke={onRevokeKey}
      />
    </li>
  );
}

/** What its role carries and no assistant may hold, said to the administrator. */
function IgnoredPermissions({ permissions }: { permissions: string[] }) {
  const { t } = useTranslation("api_keys");
  const { data: capabilities } = useApiKeyCapabilities();
  const label = usePermissionLabel(capabilities?.catalog);
  if (permissions.length === 0) return null;
  return (
    <p className="text-xs text-on-warning">
      {t("assistants.withoutEffect", {
        permissions: permissions.map(label).join(", "),
      })}
    </p>
  );
}

function AssistantKeys({
  assistant,
  onReplace,
  onRevoke,
}: {
  assistant: Assistant;
  onReplace: (key: ApiKey) => void;
  onRevoke: (key: ApiKey) => void;
}) {
  const { t } = useTranslation("api_keys");
  if (assistant.keys.length === 0) {
    return <p className="text-xs text-on-muted">{t("assistants.noKey")}</p>;
  }
  return (
    <ul className="space-y-1">
      {assistant.keys.map((held) => {
        return (
          <li
            key={held.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-1.5"
          >
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-on-muted">
              <code className="font-mono text-on-secondary">
                {held.key_prefix}…
              </code>
              <span>
                {held.last_used_at
                  ? `${t("table.lastUsed")}: ${formatDate(held.last_used_at)}`
                  : t("table.notUsedYet")}
              </span>
              {held.expires_at && (
                <span>
                  {`${t("table.expires")}: ${formatDate(held.expires_at)}`}
                </span>
              )}
              <ApiKeyBadges apiKey={held} />
            </span>
            <span className="flex items-center gap-1">
              {assistant.is_active && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("assistants.replaceNamed", {
                    name: `${assistant.name} ${held.key_prefix}…`,
                  })}
                  onClick={() => onReplace(held)}
                >
                  {t("assistants.replace")}
                </Button>
              )}
              {assistant.is_active && (
                <span aria-hidden="true" className="w-px h-5 bg-border mx-1" />
              )}
              <Button
                variant="ghostDanger"
                size="sm"
                aria-label={t("revokeNamed", {
                  name: `${assistant.name} ${held.key_prefix}…`,
                })}
                onClick={() => onRevoke(held)}
              >
                {t("revoke")}
              </Button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
