import { useTranslation } from "react-i18next";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { builtinRoleAccess } from "@/modules/settings/memberRoleAccess";
import type { AssistantChoices, AssistantRole } from "../types";

const CUSTOM = "custom:";

interface AssistantRoleSelectProps {
  value: AssistantRole;
  /** What the server offers; nothing else is listed to be picked. */
  choices?: AssistantChoices;
  onChange: (role: AssistantRole) => void;
  /** A visible label, with what the chosen level amounts to under the list. */
  label?: string;
  "aria-label"?: string;
  /**
   * The custom role held now. Named even when the server does not offer it
   * (it carries more than an assistant may hold), so the list never shows
   * another one as held.
   */
  heldRoleName?: string | null;
  disabled?: boolean;
  wrapperClassName?: string;
}

/** What an assistant may do: one of the levels or custom roles allowed to it. */
export default function AssistantRoleSelect({
  value,
  choices,
  onChange,
  label,
  heldRoleName,
  ...rest
}: AssistantRoleSelectProps) {
  const { t } = useTranslation("common");
  const roles = choices?.roles ?? [];
  const held = "role_id" in value ? value.role_id : null;
  const heldIsOffered = roles.some((r) => r.id === held);
  // The levels the server offers an assistant, and what each amounts to.
  const levelName = (level: string) =>
    // i18n-keys: viewer | user
    t(`settings.organization.memberRoles.${level}`);

  return (
    <NativeSelect
      {...rest}
      label={label}
      description={
        label && "role" in value
          ? // i18n-keys: readOnly | readWrite
            t(
              `settings.organization.memberRoleAccess.${builtinRoleAccess(value.role)}`,
            )
          : undefined
      }
      value={"role" in value ? value.role : `${CUSTOM}${value.role_id}`}
      onChange={(e) => {
        const picked = e.target.value;
        onChange(
          picked.startsWith(CUSTOM)
            ? { role_id: picked.slice(CUSTOM.length) }
            : { role: picked },
        );
      }}
    >
      <optgroup label={t("settings.organization.memberRoleGroups.builtin")}>
        {(choices?.levels ?? []).map((level) => (
          <option key={level} value={level}>
            {levelName(level)}
          </option>
        ))}
      </optgroup>
      {(roles.length > 0 || held) && (
        <optgroup label={t("settings.organization.memberRoleGroups.custom")}>
          {held && !heldIsOffered && (
            <option value={`${CUSTOM}${held}`} disabled>
              {heldRoleName}
            </option>
          )}
          {roles.map((r) => (
            <option key={r.id} value={`${CUSTOM}${r.id}`}>
              {r.name}
            </option>
          ))}
        </optgroup>
      )}
    </NativeSelect>
  );
}
