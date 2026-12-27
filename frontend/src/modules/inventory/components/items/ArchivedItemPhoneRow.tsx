import { useTranslation } from "react-i18next";
import { RotateCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { categoryLabel } from "@/lib/i18nHelpers";
import { ActionMenu, PhoneListRow } from "@/module-sdk";
import { archivedReasonLabel } from "@/modules/shared/lib/archiveReasons";
import type { ArchivedItem } from "@/types";
import { formatDate } from "@/utils/helpers";

interface Props {
  item: ArchivedItem;
  quantityText: string;
  placeText: string;
  /** Left out for an account that may not bring products back. */
  onRestore?: () => void;
  /** Left out where permanent removal is off or not this account's to do. */
  onPurge?: () => void;
  busy: boolean;
}

/**
 * One archived product on a phone. It has no page of its own, so the row says
 * why and when it was archived, and the note written then.
 */
export function ArchivedItemPhoneRow({
  item,
  quantityText,
  placeText,
  onRestore,
  onPurge,
  busy,
}: Props) {
  const { t } = useTranslation(["items", "common"]);
  const facts = [
    item.category && categoryLabel(t, item.category.code, item.category.name),
    item.location_id && placeText,
    item.deleted_at &&
      `${t("items:archivedDeletedAtLabel")}: ${formatDate(item.deleted_at)}`,
  ].filter(Boolean);
  const actions = [
    ...(onRestore
      ? [
          {
            id: "restore",
            label: t("items:restoreItem"),
            icon: <RotateCcw size={16} />,
            disabled: busy,
            onSelect: onRestore,
          },
        ]
      : []),
    ...(onPurge
      ? [
          {
            id: "purge",
            label: t("items:purgeItem"),
            icon: <Trash2 size={16} />,
            destructive: true,
            disabled: busy,
            onSelect: onPurge,
          },
        ]
      : []),
  ];
  return (
    <PhoneListRow
      title={item.name}
      badges={
        // A reason is up to a whole sentence when an API client wrote it.
        <Badge
          variant="outline"
          className="whitespace-normal [overflow-wrap:anywhere]"
        >
          {archivedReasonLabel(t, item.deletion_reason)}
        </Badge>
      }
      value={quantityText}
      action={
        actions.length > 0 && (
          // In a menu even when it is Restore alone: a button beside the
          // text leaves a narrow phone only a few rows.
          <ActionMenu
            label={t("common:a11y.actionsNamed", { name: item.name })}
            actions={actions}
          />
        )
      }
    >
      <p className="mt-0.5 break-words text-xs text-on-secondary">
        {facts.join(" · ")}
      </p>
      {item.deletion_notes && (
        <p className="mt-0.5 text-xs text-on-secondary [overflow-wrap:anywhere]">
          {t("items:archivedNoteLabel")}: {item.deletion_notes}
        </p>
      )}
    </PhoneListRow>
  );
}
