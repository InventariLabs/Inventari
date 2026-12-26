import { Download, History, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { ActionMenu, PhoneListRow, type ActionMenuAction } from "@/module-sdk";
import type { TemplateCardProps } from "@/modules/shared/components/TemplateCard";
import { formatDate } from "@/utils/helpers";

/**
 * A document template in a phone's list, with what `TemplateCard` says and
 * offers: a tap edits it, and the rest is in the row's menu.
 */
export function TemplatePhoneRow({
  template: tpl,
  typeLabels,
  onEdit,
  onDelete,
  defaultLabel,
  onRefreshCopy,
  isRefreshPending = false,
  onReset,
  isResetPending = false,
  onExport,
  readOnly = false,
}: TemplateCardProps) {
  const { t } = useTranslation("common");
  const facts = [
    // With one type to choose from, naming it tells the templates apart by
    // nothing.
    Object.keys(typeLabels).length !== 1 &&
      (typeLabels[tpl.document_type] ?? t("templates.typeUnknown")),
    tpl.updated_at && `${t("templates.updated")} ${formatDate(tpl.updated_at)}`,
  ].filter(Boolean);

  const actions: (ActionMenuAction | false | undefined)[] = [
    {
      id: "edit",
      label: t("actions.edit"),
      icon: <Pencil size={16} />,
      onSelect: () => onEdit(tpl),
    },
    onExport && {
      id: "export",
      label: t("templates.export"),
      icon: <Download size={16} />,
      onSelect: () => onExport(tpl),
    },
    tpl.source_outdated &&
      onRefreshCopy && {
        id: "refresh",
        label: t("templates.refreshCopy"),
        icon: <History size={16} />,
        disabled: isRefreshPending,
        onSelect: () => onRefreshCopy(tpl),
      },
    tpl.source_modified &&
      onReset && {
        id: "reset",
        label: t("templates.reset"),
        icon: <RotateCcw size={16} />,
        disabled: isResetPending,
        onSelect: () => onReset(tpl),
      },
    {
      id: "delete",
      label: t("actions.delete"),
      icon: <Trash2 size={16} />,
      destructive: true,
      onSelect: () => onDelete(tpl),
    },
  ];
  const isModified = Boolean(onReset && tpl.source_modified);

  return (
    <PhoneListRow
      data-testid="template-card"
      title={tpl.name}
      onOpen={readOnly ? undefined : () => onEdit(tpl)}
      badges={
        tpl.is_default || isModified ? (
          <>
            {tpl.is_default && (
              <Badge variant="info">
                {defaultLabel ?? t("templates.default")}
              </Badge>
            )}
            {isModified && (
              <Badge variant="warning" data-testid="template-modified-badge">
                {t("templates.modifiedNote")}
              </Badge>
            )}
          </>
        ) : undefined
      }
      action={
        readOnly ? undefined : (
          <ActionMenu
            label={t("a11y.actionsNamed", { name: tpl.name })}
            actions={actions.filter((action): action is ActionMenuAction =>
              Boolean(action),
            )}
          />
        )
      }
    >
      <p className="mt-0.5 break-words text-xs text-on-muted">
        {facts.join(" · ")}
      </p>
      {tpl.source_outdated && (
        <p
          data-testid="template-outdated-note"
          className="mt-0.5 text-xs text-on-warning"
        >
          {t("templates.outdatedCopy")}
        </p>
      )}
    </PhoneListRow>
  );
}
