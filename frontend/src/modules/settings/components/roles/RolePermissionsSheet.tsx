import { extractApiError } from "@/lib/errors";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { AlertTriangle, Info, Lock, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormSheetFooter } from "@/components/ui/FormSheetFooter";
import { Input } from "@/components/ui/Input";
import { InlineQueryError } from "@/components/ui/QueryResult";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { DiscardDraftDialog, useDiscardGuard } from "@/module-sdk";
import {
  useDeleteRole,
  useRenameRole,
  useRoleMembers,
  useUpdateRolePermissions,
  type Role,
} from "@/modules/settings/hooks/useRoles";
import { PermissionGroupList } from "@/modules/shared/components/PermissionGroupList";
import type {
  ListedPermission,
  PermissionGroup,
} from "@/modules/shared/lib/permissionGroups";
import {
  invisiblePermissions,
  missingReads,
  roleDisplayName,
} from "./rolePermissions";

interface RolePermissionsSheetProps {
  role: Role;
  groups: PermissionGroup[];
  onClose: () => void;
}

/**
 * "Granted" is what is stored; a draft not saved yet, or whose save failed, is
 * a selection.
 */
function sheetSubtitle(
  t: TFunction,
  readOnly: boolean,
  dirty: boolean,
  n: number,
): string {
  if (readOnly) return t("settings.rbac.systemRole");
  return dirty
    ? t("settings.rbac.editSubtitleUnsaved", { n })
    : t("settings.rbac.editSubtitle", { n });
}

/** What the delete question can truthfully say about who holds the role. */
function deleteMessage(
  t: TFunction,
  failed: boolean,
  holders: unknown[] | undefined,
): string {
  if (failed) return t("settings.rbac.deleteUnknown");
  if (!holders) return t("settings.rbac.deleteChecking");
  return holders.length > 0
    ? t("settings.rbac.deleteBlocked")
    : t("settings.rbac.deleteMessage");
}

/**
 * What one role may do, edited one role at a time.
 *
 * Master–detail rather than a roles × permissions matrix: administrators ask
 * about one role at a time, and here each permission has room for its
 * description.
 */
export function RolePermissionsSheet({
  role,
  groups,
  onClose,
}: RolePermissionsSheetProps) {
  const { t } = useTranslation("common");
  const updateMutation = useUpdateRolePermissions();
  const renameMutation = useRenameRole();
  const deleteMutation = useDeleteRole();

  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState(role.name);
  const [deleting, setDeleting] = useState(false);
  const members = useRoleMembers(deleting ? role.id : null);
  // No answer is not "nobody": the role may go only once the read has said who
  // holds it.
  const holders = members.isError ? undefined : members.data;
  const held = !!holders && holders.length > 0;

  const [granted, setGranted] = useState<Set<string>>(
    () => new Set(role.permissions),
  );

  const readOnly = role.is_system;
  const displayName = roleDisplayName(role, t);
  const dirty = useMemo(() => {
    const before = new Set(role.permissions);
    return (
      before.size !== granted.size ||
      [...granted].some((key) => !before.has(key))
    );
  }, [granted, role.permissions]);

  // Every way out but a save or a delete asks first once a permission has been
  // ticked or cleared.
  const discard = useDiscardGuard(
    dirty,
    onClose,
    t("settings.rbac.editTitle", { name: displayName }),
  );

  // Keys from a module that is no longer enabled. They have no checkbox, so a
  // save without them would revoke access nobody touched.
  const carried = useMemo(
    () => invisiblePermissions(granted, groups),
    [granted, groups],
  );

  // Reads the granted modules' screens need but this role does not hold: the
  // member would see the module and a refusal on every list in it.
  const unreadable = useMemo(
    () => (readOnly ? [] : missingReads(granted, groups)),
    [granted, groups, readOnly],
  );

  /** The key itself as fallback: a module shipping no translation still reads. */
  const labelOf = (permission: ListedPermission) =>
    t(permission.label_key, { defaultValue: permission.key });

  const descriptionOf = (permission: ListedPermission) =>
    permission.description_key
      ? t(permission.description_key, { defaultValue: "" }) || null
      : null;

  function toggle(key: string) {
    setGranted((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleAll(keys: string[], on: boolean) {
    setGranted((prev) => {
      const next = new Set(prev);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    try {
      await updateMutation.mutateAsync({
        roleId: role.id,
        permissions: [...granted],
      });
      toast.success(t("settings.rbac.saveSuccess"));
      onClose();
    } catch (error) {
      toast.error(extractApiError(error, t("settings.rbac.saveError")));
    }
  }

  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="2xl"
      aria-label={t("settings.rbac.editTitle", { name: displayName })}
    >
      <SheetHeader onClose={discard.requestClose}>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-on text-base md:text-lg break-words">
            {displayName}
          </h2>
          <p className="text-xs text-on-muted mt-0.5">
            {sheetSubtitle(t, readOnly, dirty, granted.size)}
          </p>
        </div>
        {/* Renaming and deleting act on the role, not on this edit, so they are
            not in the footer. */}
        {!readOnly && (
          <ActionMenu
            label={t("settings.rbac.roleActions", { name: displayName })}
            layer="modal"
            actions={[
              {
                id: "rename",
                label: t("settings.rbac.rename"),
                icon: <Pencil size={16} />,
                onSelect: () => {
                  setNewName(role.name);
                  setRenaming(true);
                },
              },
              {
                id: "delete",
                label: t("actions.delete"),
                icon: <Trash2 size={16} />,
                destructive: true,
                onSelect: () => setDeleting(true),
              },
            ]}
          />
        )}
      </SheetHeader>

      <SheetBody className="p-5">
        <PermissionGroupList
          groups={groups}
          granted={granted}
          readOnly={readOnly}
          onToggle={toggle}
          onToggleAll={toggleAll}
          labelOf={labelOf}
          descriptionOf={descriptionOf}
        >
          {carried.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg bg-surface-raised px-3 py-2 text-xs text-on-secondary">
              <Info
                size={14}
                className="mt-0.5 shrink-0 text-on-muted"
                aria-hidden
              />
              {t("settings.rbac.carriedPermissions", { n: carried.length })}
            </p>
          )}

          {unreadable.length > 0 && (
            <p
              role="status"
              className="flex items-start gap-2 rounded-lg bg-surface-raised px-3 py-2 text-xs text-on-secondary"
            >
              <AlertTriangle
                size={14}
                className="mt-0.5 shrink-0 text-amber-500"
                aria-hidden
              />
              {t("settings.rbac.missingReads", {
                permissions: unreadable.map(labelOf).join(", "),
              })}
            </p>
          )}
        </PermissionGroupList>
      </SheetBody>

      {readOnly ? (
        <SheetFooter className="space-y-2">
          <p className="flex items-center gap-2 text-xs text-on-muted">
            <Lock size={14} aria-hidden />
            {t("settings.rbac.systemRoleFooter")}
          </p>
          <SheetActions>
            <Button variant="outline" onClick={discard.requestClose}>
              {t("actions.close")}
            </Button>
          </SheetActions>
        </SheetFooter>
      ) : (
        <FormSheetFooter
          isPending={updateMutation.isPending}
          lineCount={0}
          cancelText={t("actions.cancel")}
          submitText={t("actions.save")}
          submitDisabled={!dirty}
          onCancel={discard.requestClose}
          onSubmit={(event) => void save(event)}
        />
      )}

      <DiscardDraftDialog {...discard.dialogProps} />

      <ConfirmDialog
        open={renaming}
        title={t("settings.rbac.rename")}
        message={t("settings.rbac.renameMessage")}
        confirmLabel={t("actions.save")}
        cancelLabel={t("actions.cancel")}
        confirmDisabled={
          !newName.trim() ||
          newName.trim() === role.name ||
          renameMutation.isPending
        }
        onConfirm={() => {
          renameMutation.mutate(
            { roleId: role.id, name: newName.trim() },
            {
              onSuccess: () => {
                setRenaming(false);
                toast.success(t("settings.rbac.renameSuccess"));
              },
              onError: (err: unknown) =>
                toast.error(
                  extractApiError(err, t("settings.rbac.renameError")),
                ),
            },
          );
        }}
        onCancel={() => setRenaming(false)}
      >
        <Input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          aria-label={t("settings.rbac.roleNameLabel")}
          autoFocus
        />
      </ConfirmDialog>

      {/* A held role cannot be deleted until those people's role is changed, so
          this dialog then only informs. */}
      <ConfirmDialog
        open={deleting}
        variant="danger"
        title={t("settings.rbac.deleteTitle", { name: role.name })}
        message={deleteMessage(t, members.isError, holders)}
        confirmLabel={t("actions.delete")}
        cancelLabel={held ? t("actions.close") : t("actions.cancel")}
        hideConfirm={held}
        confirmDisabled={!holders || deleteMutation.isPending}
        onConfirm={() => {
          deleteMutation.mutate(role.id, {
            onSuccess: () => {
              setDeleting(false);
              toast.success(t("settings.rbac.deleteSuccess"));
              onClose();
            },
            // The holders read here are a snapshot; the server decides and
            // names the rule that stopped the delete.
            onError: (err: unknown) =>
              toast.error(extractApiError(err, t("settings.rbac.deleteError"))),
          });
        }}
        onCancel={() => setDeleting(false)}
      >
        {members.isError && (
          <InlineQueryError
            error={members.error}
            message={t("settings.rbac.holdersError")}
            onRetry={() => void members.refetch()}
          />
        )}
        {held && (
          <ul className="max-h-40 space-y-1 overflow-y-auto rounded-lg bg-surface-raised p-3 text-sm">
            {holders.map((holder) => (
              // One string, so a screen reader does not read the name and the
              // address as separate fragments.
              <li key={holder.id} className="truncate text-on-secondary">
                {/* An assistant has no mailbox: its name says what it is. */}
                {holder.full_name && !holder.is_assistant
                  ? `${holder.full_name} · ${holder.email}`
                  : (holder.full_name ?? holder.email)}
              </li>
            ))}
          </ul>
        )}
      </ConfirmDialog>
    </Sheet>
  );
}
