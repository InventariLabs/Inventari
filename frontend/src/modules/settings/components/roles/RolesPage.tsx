import { extractApiError } from "@/lib/errors";
import {
  PageActions,
  PhoneList,
  PhoneListRow,
  TableOrCards,
} from "@/module-sdk";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Lock, Plus, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryFailure } from "@/components/ui/QueryResult";
import { Input } from "@/components/ui/Input";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { FormSheetFooter } from "@/components/ui/FormSheetFooter";
import { DiscardDraftDialog, useDiscardGuard } from "@/module-sdk";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import {
  useCreateRole,
  usePermissionCatalog,
  useRoles,
  type Role,
} from "@/modules/settings/hooks/useRoles";
import { RolePermissionsSheet } from "./RolePermissionsSheet";
import { usePermissionGroupLabel } from "@/modules/shared/hooks/permissionGroupLabel";
import { permissionGroups } from "@/modules/shared/lib/permissionGroups";
import { roleDisplayName, summarizeRole } from "./rolePermissions";

/**
 * "Built-in" in words: a padlock alone does not say why the row is locked, and
 * reads as "you may not change permissions".
 */
function BuiltInChip({ label, title }: { label: string; title: string }) {
  return (
    <span
      title={title}
      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-surface-raised px-2 py-0.5 text-[10px] font-medium uppercase tracking-widest text-on-secondary"
    >
      <Lock size={10} aria-hidden />
      {label}
    </span>
  );
}

/**
 * The organisation's roles, and what each of them may do.
 *
 * A list, not a roles × permissions matrix: that grows a column with every
 * permission of every installed module, while administrators ask about one role
 * at a time.
 */
export default function RolesPage() {
  const { t } = useTranslation("common");
  const { setHeader } = useModulePageHeader();
  const areaLabel = usePermissionGroupLabel();
  const { data: roles, isLoading, isError, error, refetch } = useRoles();
  const { data: catalog, isLoading: catalogLoading } = usePermissionCatalog();
  const createMutation = useCreateRole();

  const [editing, setEditing] = useState<Role | null>(null);
  const [creating, setCreating] = useState(false);
  const [newRoleName, setNewRoleName] = useState("");
  // A name typed into the create sheet is work, so closing asks before dropping
  // it. A discarded name does not come back when the sheet opens again.
  const closeCreate = useCallback(() => {
    setCreating(false);
    setNewRoleName("");
  }, []);
  const discardCreate = useDiscardGuard(
    creating && newRoleName.trim() !== "",
    closeCreate,
    t("settings.rbac.createRole"),
  );

  useEffect(() => {
    setHeader({
      title: t("settings.rbac.title"),
      subtitle: t("settings.rbac.subtitle"),
      actions: (
        // A failed list does not say which roles exist, so no new one is
        // offered beside it.
        <PageActions
          size="default"
          actions={[
            {
              id: "new-role",
              role: "create",
              label: t("settings.rbac.createRole"),
              icon: <Plus size={16} aria-hidden="true" />,
              disabled: isError,
              onSelect: () => setCreating(true),
            },
          ]}
        />
      ),
    });
  }, [setHeader, t, isError]);

  const groups = useMemo(() => permissionGroups(catalog), [catalog]);

  /** "Documents, Stock takes, Products": every area the role touches. */
  function scopeOf(role: Role): string {
    const { areas } = summarizeRole(role, groups);
    if (areas.length === 0) return t("settings.rbac.noPermissions");
    const byId = new Map(groups.map((g) => [g.id, g]));
    return areas.map((id) => areaLabel(byId.get(id)!)).join(", ");
  }

  async function createRole(event: React.FormEvent) {
    event.preventDefault();
    const name = newRoleName.trim();
    if (!name) return;
    try {
      const role = await createMutation.mutateAsync({ name, permissions: [] });
      setNewRoleName("");
      setCreating(false);
      toast.success(t("settings.rbac.createSuccess"));
      // Straight into the editor: a role with no permissions does nothing.
      setEditing(role);
    } catch (error) {
      toast.error(extractApiError(error, t("settings.rbac.createError")));
    }
  }

  if (isLoading || catalogLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 size={20} className="animate-spin text-on-muted" />
      </div>
    );
  }

  const list = roles ?? [];
  const hasCustomRole = list.some((role) => !role.is_system);

  return (
    <div className="space-y-4 md:space-y-6">
      {/* "No custom roles yet" is an answer a failed read cannot give. */}
      {isError ? (
        <QueryFailure error={error} onRetry={() => refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title={t("settings.rbac.emptyTitle")}
          description={t("settings.rbac.emptyDescription")}
          primaryAction={
            <Button
              leftIcon={<Plus size={16} />}
              onClick={() => setCreating(true)}
            >
              {t("settings.rbac.createRole")}
            </Button>
          }
        />
      ) : (
        <TableOrCards
          table={
            <Card className="relative overflow-x-auto p-0">
              <table
                data-testid="roles-table"
                className="w-full min-w-[720px] table-fixed text-sm"
              >
                <colgroup>
                  <col className="w-[25%]" />
                  <col className="w-[35%]" />
                  <col className="w-[15%]" />
                  <col className="w-[10%]" />
                  <col className="w-[15%]" />
                </colgroup>
                <thead className="bg-surface-raised border-b border-border">
                  <tr>
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-left font-medium text-on-secondary"
                    >
                      {t("settings.rbac.roleColumn")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-left font-medium text-on-secondary"
                    >
                      {t("settings.rbac.scopeColumn")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-right font-medium text-on-secondary"
                    >
                      {t("settings.rbac.countColumn")}
                    </th>
                    {/* Deleting a role somebody holds is refused, so the row
                        shows the number. */}
                    <th
                      scope="col"
                      className="px-4 py-2.5 text-right font-medium text-on-secondary"
                    >
                      {t("settings.rbac.membersColumn")}
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      <span className="sr-only">{t("actions.edit")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((role) => (
                    <tr
                      key={role.id}
                      className="border-b border-border/60 last:border-0 hover:bg-surface-raised/50"
                    >
                      <td className="px-4 py-3">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                          <span className="min-w-0 font-medium text-on break-words">
                            {roleDisplayName(role, t)}
                          </span>
                          {role.is_system && (
                            <BuiltInChip
                              label={t("settings.rbac.builtInBadge")}
                              title={t("settings.rbac.systemRole")}
                            />
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-on-secondary">
                        {scopeOf(role)}
                      </td>
                      <td className="px-4 py-3 text-right text-on-muted tabular-nums">
                        {(role.permissions ?? []).length}
                      </td>
                      <td className="px-4 py-3 text-right text-on-muted tabular-nums">
                        {role.member_count}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="whitespace-nowrap"
                          onClick={() => setEditing(role)}
                        >
                          {role.is_system
                            ? t("actions.view")
                            : t("settings.rbac.editPermissions")}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          }
          cards={
            <PhoneList data-testid="roles-cards">
              {list.map((role) => (
                <PhoneListRow
                  key={role.id}
                  title={roleDisplayName(role, t)}
                  onOpen={() => setEditing(role)}
                  badges={
                    role.is_system ? (
                      <Badge
                        variant="secondary"
                        title={t("settings.rbac.systemRole")}
                      >
                        <Lock size={10} className="mr-1" aria-hidden />
                        {t("settings.rbac.builtInBadge")}
                      </Badge>
                    ) : undefined
                  }
                >
                  <p className="mt-0.5 text-xs text-on-muted">
                    {t("settings.rbac.membersCount", {
                      count: role.member_count,
                    })}
                    {" · "}
                    {scopeOf(role)}
                  </p>
                </PhoneListRow>
              ))}
            </PhoneList>
          }
        />
      )}

      {!isError && list.length > 0 && (
        <div className="space-y-1.5 text-xs text-on-muted">
          {/* Why the locked rows are locked, and what to do instead. True
              of the built-in levels always, so it stays once custom roles
              exist. */}
          <p>
            {t("settings.rbac.builtInNote")}{" "}
            <Button
              variant="ghost"
              size="inline"
              className="min-h-6 text-xs underline"
              onClick={() => setCreating(true)}
            >
              {t("settings.rbac.createRole")}
            </Button>
          </p>
          {/* The empty state's advice, repeated here because the built-in
              levels keep the list from ever being empty. */}
          {!hasCustomRole && <p>{t("settings.rbac.emptyDescription")}</p>}
        </div>
      )}

      {editing && (
        <RolePermissionsSheet
          role={editing}
          groups={groups}
          onClose={() => setEditing(null)}
        />
      )}

      {creating && (
        <Sheet
          open
          onClose={discardCreate.requestClose}
          maxWidth="sm"
          aria-label={t("settings.rbac.createRole")}
        >
          <SheetHeader
            title={t("settings.rbac.createRole")}
            onClose={discardCreate.requestClose}
          />
          <SheetBody className="p-5">
            <label
              htmlFor="new-role-name"
              className="block text-sm font-medium text-on-secondary mb-1.5"
            >
              {t("settings.rbac.roleNameLabel")}
            </label>
            <Input
              id="new-role-name"
              value={newRoleName}
              onChange={(e) => setNewRoleName(e.target.value)}
              placeholder={t("settings.rbac.newRolePlaceholder")}
              autoFocus
            />
            <p className="mt-1.5 text-xs text-on-muted">
              {t("settings.rbac.createHint")}
            </p>
          </SheetBody>
          <FormSheetFooter
            isPending={createMutation.isPending}
            lineCount={0}
            cancelText={t("actions.cancel")}
            submitText={t("actions.create")}
            submitDisabled={!newRoleName.trim()}
            onCancel={discardCreate.requestClose}
            onSubmit={(event) => void createRole(event)}
          />
          <DiscardDraftDialog {...discardCreate.dialogProps} />
        </Sheet>
      )}
    </div>
  );
}
