import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Select } from "@/components/ui/Select";
import { rolesApi } from "@/lib/api/admin";
import { useOrgMembers } from "@/modules/approvals/hooks/useOrgMembers";
import { useOrgRoles } from "@/modules/approvals/hooks/useOrgRoles";
import { roleLabel } from "@/modules/approvals/roleLabels";

interface RoleMembersPickerProps {
  selectedUserIds: string[];
  onAdd: (userIds: string[]) => void;
}

/**
 * Adds a role's current holders as individual people, not the role, so later
 * joiners are not added. Hidden if roles (403 without the configuration grant)
 * or members failed to load.
 */
export function RoleMembersPicker({
  selectedUserIds,
  onAdd,
}: RoleMembersPickerProps) {
  const { t } = useTranslation("approvals");
  const { data: roles = [], isError } = useOrgRoles();
  const { data: everyone, isError: membersFailed } = useOrgMembers();
  // Approvers are picked here, and an assistant is never one.
  const members = useMemo(
    () => (everyone ?? []).filter((m) => !m.is_assistant),
    [everyone],
  );

  // Same order as the requester picker.
  const options = useMemo(
    () =>
      [...roles]
        .sort(
          (a, b) =>
            Number(a.is_system) - Number(b.is_system) ||
            a.name.localeCompare(b.name),
        )
        .map((role) => ({
          id: role.id,
          name: role.is_system ? roleLabel(t, role.name) : role.name,
        })),
    [roles, t],
  );

  // Without members an empty match would wrongly say "nobody new to add".
  if (isError || membersFailed || options.length === 0) return null;

  const addRole = async (roleId: string) => {
    const role = roles.find((r) => r.id === roleId);
    if (!role) return;
    const name = role.is_system ? roleLabel(t, role.name) : role.name;
    try {
      const holders = new Set(
        role.is_system
          ? members.filter((m) => m.role === role.name).map((m) => m.id)
          : (await rolesApi.members(role.id)).map((holder) => holder.id),
      );
      const added = members
        .filter(
          (m) =>
            m.is_active !== false &&
            holders.has(m.id) &&
            !selectedUserIds.includes(m.id),
        )
        .map((m) => m.id);
      if (added.length === 0) {
        toast.info(t("workflows.roleAddsNobody", { role: name }));
        return;
      }
      onAdd(added);
    } catch {
      toast.error(t("workflows.roleMembersFailed"));
    }
  };

  return (
    <Select
      label={t("workflows.addRole")}
      value=""
      placeholder={t("workflows.addRolePlaceholder")}
      options={options}
      onChange={(id) => void addRole(id)}
    />
  );
}
