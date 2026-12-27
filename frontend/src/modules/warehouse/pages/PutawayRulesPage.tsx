import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Plus, Pencil, Trash2, ArrowDownToLine } from "lucide-react";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useScopedCategories } from "@/modules/shared/hooks/useCategories";
import { categoryLabel } from "@/lib/i18nHelpers";
import { useStorageTypes } from "@/modules/shared/hooks/useStorages";
import { contextTagLabel } from "@/modules/warehouse/lib/contextTagLabel";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { ActionMenu, PageActions, PhoneListRow } from "@/module-sdk";
import { useConfirm } from "@/hooks/useConfirm";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryFailure } from "@/components/ui/QueryResult";
import { extractApiError } from "@/lib/errors";
import {
  usePutawayRules,
  useCreatePutawayRule,
  useUpdatePutawayRule,
  useDeletePutawayRule,
} from "@/modules/warehouse/hooks/usePutawayRules";
import type {
  PutawayRule,
  PutawayRuleCreate,
  PutawayRuleUpdate,
} from "@/modules/warehouse/api/putaway";
import { PutawayRuleEditorDialog } from "@/modules/warehouse/components/PutawayRuleEditorDialog";
import { SilencedHomeShelves } from "@/modules/warehouse/components/SilencedHomeShelves";
import { PhoneSearchList } from "@/modules/shared/components/PhoneSearchList";
import { StorageRequired } from "@/modules/shared/components/StorageRequired";
import { TableOrCards, useLocationOffer } from "@/module-sdk";
import { toast } from "sonner";

/** Why a shelf of a rule takes no goods; a shelf past the head is named. */
function shelfHeldLabel(
  t: TFunction,
  shelf: NonNullable<PutawayRule["locations"]>[number],
  isHead: boolean,
): string {
  const reasons: Record<string, string> = {
    archived: t("putaway.status.shelfHeld.archived"),
    not_internal: t("putaway.status.shelfHeld.not_internal"),
    receiving: t("putaway.status.shelfHeld.receiving"),
    quarantine: t("putaway.status.shelfHeld.quarantine"),
  };
  const reason =
    reasons[shelf.unavailable_reason ?? ""] ??
    t("putaway.status.targetInactive");
  return isHead
    ? reason
    : t("putaway.status.shelfHeldNamed", {
        name: shelf.location_name ?? "—",
        reason,
      });
}

interface RuleListProps {
  rules: PutawayRule[];
  /** What a rule matches, in words. */
  label: (rule: PutawayRule) => string;
  /** Absent for a reader who may not change a rule. */
  actions?: {
    onEdit: (rule: PutawayRule) => void;
    onDelete: (rule: PutawayRule) => void;
  };
}

/** Where a rule sends the goods, and what stops it from doing so. */
function RuleTarget({ rule }: { rule: PutawayRule }) {
  const { t } = useTranslation("warehouse");
  return (
    <div className="text-xs text-on-secondary">
      → {t("putaway.columns.target", "To location")}:{" "}
      {rule.target_location_name ??
        (rule.target_location_id
          ? `${rule.target_location_id.slice(0, 8)}…`
          : "—")}
      {/* Each shelf the rule walks past says why: held back (receiving area,
          quarantine), archived or virtual. A rule with an old payload and no
          list keeps the generic mark. */}
      {(rule.locations ?? []).map((shelf, index) =>
        shelf.unavailable_reason ? (
          <Badge key={shelf.location_id} variant="warning" className="ml-2">
            {shelfHeldLabel(t, shelf, index === 0)}
          </Badge>
        ) : null,
      )}
      {rule.target_location_active === false && !rule.locations?.length && (
        <Badge variant="warning" className="ml-2">
          {t("putaway.status.targetInactive", "Location inactive")}
        </Badge>
      )}
      {/* A rule walks an ordered list; this row named only its head, so a rule
          with one shelf and a rule with four read identically. */}
      {(rule.locations?.length ?? 0) > 1 && (
        <span className="ml-2">
          {t("putaway.status.moreShelves", {
            count: (rule.locations?.length ?? 1) - 1,
          })}
        </span>
      )}
    </div>
  );
}

function RuleStatus({ rule }: { rule: PutawayRule }) {
  const { t } = useTranslation("warehouse");
  return rule.is_active ? (
    <Badge variant="success">{t("putaway.status.active", "Active")}</Badge>
  ) : (
    <Badge variant="outline">{t("putaway.status.inactive", "Inactive")}</Badge>
  );
}

function RuleActions({
  rule,
  label,
  actions,
}: {
  rule: PutawayRule;
  label: RuleListProps["label"];
  actions: NonNullable<RuleListProps["actions"]>;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <div className="flex items-center justify-end gap-1">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => actions.onEdit(rule)}
        aria-label={`${t("common:actions.edit", "Edit")} ${label(rule)}`}
      >
        <Pencil size={16} />
      </Button>
      <span aria-hidden="true" className="w-px h-5 shrink-0 bg-border mx-1" />
      <Button
        variant="ghostDanger"
        size="sm"
        onClick={() => actions.onDelete(rule)}
        aria-label={`${t("common:actions.delete", "Delete")} ${label(rule)}`}
      >
        <Trash2 size={16} />
      </Button>
    </div>
  );
}

function RulePhoneList({ rules, label, actions }: RuleListProps) {
  const { t } = useTranslation(["warehouse", "common"]);
  return (
    <PhoneSearchList
      records={rules}
      words={(rule) => [
        label(rule),
        rule.target_location_name,
        ...(rule.locations ?? []).map((shelf) => shelf.location_name),
      ]}
    >
      {(rule) => (
        <PhoneListRow
          key={rule.id}
          title={label(rule)}
          onOpen={actions && (() => actions.onEdit(rule))}
          // A rule in force needs no word for it. Always given, so that the
          // rule has the row's whole width and the priority stands below it.
          badges={rule.is_active ? <></> : <RuleStatus rule={rule} />}
          subValue={`${t("putaway.columns.priority", "Priority")}: ${rule.priority}`}
          action={
            actions && (
              <ActionMenu
                label={t("common:a11y.actionsNamed", { name: label(rule) })}
                actions={[
                  {
                    id: "edit",
                    label: t("common:actions.edit"),
                    icon: <Pencil size={16} />,
                    onSelect: () => actions.onEdit(rule),
                  },
                  {
                    id: "delete",
                    label: t("common:actions.delete"),
                    icon: <Trash2 size={16} />,
                    destructive: true,
                    onSelect: () => actions.onDelete(rule),
                  },
                ]}
              />
            )
          }
        >
          <RuleTarget rule={rule} />
        </PhoneListRow>
      )}
    </PhoneSearchList>
  );
}

function RuleTable({ rules, label, actions }: RuleListProps) {
  const { t } = useTranslation("warehouse");
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-sm">
        <thead className="bg-surface-raised text-left text-on-secondary">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t("putaway.columns.match", "Match")}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t("putaway.columns.priority", "Priority")}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t("putaway.columns.status", "Status")}
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              {t("putaway.columns.actions", "Actions")}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rules.map((rule) => (
            <tr key={rule.id} className="hover:bg-surface-raised/50">
              <td className="px-4 py-3">
                <div className="font-medium text-on">{label(rule)}</div>
                <RuleTarget rule={rule} />
              </td>
              <td className="px-4 py-3 text-on-secondary">{rule.priority}</td>
              <td className="px-4 py-3">
                <RuleStatus rule={rule} />
              </td>
              <td className="px-4 py-3">
                {actions && (
                  <RuleActions rule={rule} label={label} actions={actions} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RuleList(props: RuleListProps) {
  return (
    <TableOrCards
      table={<RuleTable {...props} />}
      cards={<RulePhoneList {...props} />}
    />
  );
}

/**
 * The putaway rules list.
 *
 * Reviewed against the nav-leave guard (`useFormGuard`) and deliberately left
 * out of it: nothing on this page is typed into the page. A rule is written
 * in `PutawayRuleEditorDialog`, whose tabs and links are out of reach while
 * it is open — but the command palette opens over it and can still navigate,
 * so the question could be asked. It is not armed because a rule is a handful
 * of picks (a product or category, the target shelves in order) and one
 * number, which the pickers give back in seconds, and the guard is kept for
 * forms where a stray click costs real work. Revisit if the rule grows free
 * text.
 */
export default function PutawayRulesPage() {
  const { t } = useTranslation("warehouse");
  // `all` names what a rule already carries, a module's own categories
  // included; `scoped` is what the screen offers.
  const { all: allCategories, scoped: categories } = useScopedCategories();
  const { data: storageTypes } = useStorageTypes();
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("warehouse");
  const { data: rules, isLoading, isError, error, refetch } = usePutawayRules();
  const createMutation = useCreatePutawayRule();
  const updateMutation = useUpdatePutawayRule();
  const deleteMutation = useDeletePutawayRule();
  const { confirm, confirmDialogProps } = useConfirm();
  // The "no location to aim a rule at" check reads the same scoped set the
  // editor's target picker offers — an organization whose locations all
  // belong to modules has nowhere a general rule can point.
  const { total: placeCount } = useLocationOffer({ purpose: "general" });

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<PutawayRule | null>(null);
  // the backend rejects rules on unknown tags/type codes with a 400 —
  // surface that message inside the open dialog instead of failing silently.
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setHeader({
      title: t("putaway.title"),
      subtitle: t("putaway.subtitle"),
      actions: canWrite ? (
        <PageActions
          actions={[
            {
              id: "add",
              label: t("putaway.actions.add", "Add rule"),
              icon: <Plus size={16} />,
              role: "create",
              onSelect: () => {
                setEditingRule(null);
                setSaveError(null);
                setEditorOpen(true);
              },
            },
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, canWrite]);

  const closeEditor = () => {
    setEditorOpen(false);
    setEditingRule(null);
    setSaveError(null);
  };

  const handleSubmit = (data: PutawayRuleCreate | PutawayRuleUpdate) => {
    const onError = (err: unknown) => {
      setSaveError(
        extractApiError(
          err,
          t("putaway.errors.save_failed", "Failed to save putaway rule"),
        ),
      );
    };
    if (editingRule) {
      updateMutation.mutate(
        { id: editingRule.id, data: data as PutawayRuleUpdate },
        {
          onSuccess: () => {
            // Every other create/update in these modules confirms itself;
            // these three were the exception.
            toast.success(t("putaway.updated", "Putaway rule updated"));
            closeEditor();
          },
          onError,
        },
      );
    } else {
      createMutation.mutate(data as PutawayRuleCreate, {
        onSuccess: () => {
          toast.success(t("putaway.created", "Putaway rule created"));
          closeEditor();
        },
        onError,
      });
    }
  };

  const handleDelete = async (rule: PutawayRule) => {
    const ok = await confirm({
      title: t("putaway.delete_title", "Delete putaway rule"),
      message: t(
        "putaway.confirm_delete",
        "Are you sure you want to delete this putaway rule?",
      ),
      variant: "danger",
      confirmLabel: t("common:actions.delete", "Delete"),
    });
    if (ok) {
      deleteMutation.mutate(rule.id, {
        onSuccess: () =>
          toast.success(t("putaway.deleted", "Putaway rule removed")),
      });
    }
  };

  /** Build a human-readable label for the match keys of a rule. */
  const matchKeyLabel = (rule: PutawayRule): string => {
    const parts: string[] = [];
    if (rule.product_template_id)
      parts.push(
        `${t("putaway.fields.product_template_short", "Product")}: ${rule.product_template_name ?? t("putaway.nameUnavailable")}`,
      );
    if (rule.category_id) {
      // The rule stores the category's name as of its creation; the reader
      // gets the live, translated name while the record still exists.
      const category = categories?.find((c) => c.id === rule.category_id);
      const name = category
        ? categoryLabel(t, category.code, category.name)
        : (rule.category_name ?? t("putaway.nameUnavailable"));
      parts.push(`${t("putaway.fields.category_short", "Category")}: ${name}`);
    }
    if (rule.context_tag)
      parts.push(
        `${t("putaway.fields.context_tag", "Context")}: ${contextTagLabel(t, allCategories ?? [], rule.context_tag)}`,
      );
    if (rule.location_type_code)
      parts.push(
        `${t("putaway.fields.storage_type_short", "Type")}: ${
          storageTypes?.find(
            (type) => type.type_code === rule.location_type_code,
          )?.name ?? t("putaway.nameUnavailable")
        }`,
      );
    return parts.join(" · ");
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="warehouse" />
      {isError ? (
        <QueryFailure
          error={error}
          message={t("errors.loadPutawayRulesFailed")}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <LoadingSpinner />
      ) : placeCount === 0 ? (
        // The rule editor's target field has nothing to aim at until a storage
        // exists, and the screen says so.
        <StorageRequired />
      ) : !rules || rules.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-16 text-center">
          <ArrowDownToLine size={40} className="mb-4 text-on-secondary" />
          <h2 className="text-sm md:text-lg font-semibold text-on">
            {t("putaway.empty_title")}
          </h2>
          <p className="mt-1 max-w-md text-sm text-on-secondary">
            {/* No inline fallback: the catalogs carry the sentence, and a
                fallback copy is a second sentence to keep truthful — the
                old one promised automation over an empty state. */}
            {t(
              canWrite
                ? "putaway.empty_description"
                : "putaway.empty_description_readonly",
            )}
          </p>
          {canWrite && (
            <Button
              className="mt-4"
              leftIcon={<Plus size={16} />}
              onClick={() => {
                setEditingRule(null);
                setEditorOpen(true);
              }}
            >
              {t("putaway.actions.create_first", "Create your first rule")}
            </Button>
          )}
        </div>
      ) : (
        <RuleList
          rules={rules}
          label={matchKeyLabel}
          actions={
            canWrite
              ? {
                  onEdit: (rule) => {
                    setEditingRule(rule);
                    setEditorOpen(true);
                  },
                  onDelete: handleDelete,
                }
              : undefined
          }
        />
      )}

      <SilencedHomeShelves canWrite={canWrite} />

      <PutawayRuleEditorDialog
        open={editorOpen}
        rule={editingRule}
        onClose={closeEditor}
        onSubmit={handleSubmit}
        isPending={createMutation.isPending || updateMutation.isPending}
        serverError={saveError}
        onDraftChange={() => setSaveError(null)}
      />
      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
