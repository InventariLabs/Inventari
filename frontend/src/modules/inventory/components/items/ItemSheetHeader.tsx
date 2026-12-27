import { useTranslation } from "react-i18next";
import { Package, Trash2, X } from "lucide-react";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";

/** Deleting and freeing the label speak about the record, not about the edit
 * in progress, so they sit in the header's menu rather than under Save (§4.3).
 * A label put on the wrong product is put right from here, where its code is
 * shown. */
function ItemRecordMenu({
  onDelete,
  onFreeLabel,
}: {
  onDelete?: () => void;
  onFreeLabel?: () => void;
}) {
  const { t } = useTranslation(["items", "common", "labels"]);
  const actions = [];
  if (onFreeLabel) {
    actions.push({
      id: "free-label",
      label: t("labels:actions.freeLabel"),
      onSelect: onFreeLabel,
    });
  }
  if (onDelete) {
    actions.push({
      id: "delete",
      label: t("deleteItem"),
      icon: <Trash2 size={16} />,
      destructive: true,
      onSelect: onDelete,
    });
  }
  if (actions.length === 0) return null;
  return <ActionMenu label={t("common:actions.more")} actions={actions} />;
}

/** The product sheet's header: whose record it is, its label code, and the
 * actions that speak about the record. */
export function ItemSheetHeader({
  name,
  labelCode,
  canWrite,
  onDelete,
  onFreeLabel,
  onClose,
}: {
  name: string;
  labelCode?: string | null;
  canWrite: boolean;
  onDelete?: () => void;
  onFreeLabel?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(["items", "common"]);
  return (
    <div className="z-10 flex shrink-0 items-center justify-between border-b bg-surface-card p-5 rounded-t-3xl sm:rounded-t-2xl">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-100 text-primary-600">
          <Package size={24} />
        </div>
        <div className="min-w-0">
          <h2
            id="edit-modal-title"
            className="text-base md:text-lg font-semibold leading-tight md:leading-tight text-on"
          >
            {canWrite ? t("editItem") : t("viewItem")}
          </h2>
          {/* The sheet can open scrolled to one field (an attention row lands
              on the expiry date), where the name field is out of sight; the
              header keeps saying whose record this is. */}
          <p className="row-name text-sm text-on-secondary">{name}</p>
          {labelCode && (
            <div className="flex items-center gap-1 mt-0.5">
              <span className="text-[10px] font-medium text-primary-600 bg-primary-50 px-1.5 py-0.5 rounded uppercase tracking-tighter border border-primary-100">
                {labelCode}
              </span>
            </div>
          )}
        </div>
      </div>
      {/* Deleting speaks about the item, not about the edit in progress, so it
          sits with the record's actions rather than under Save (§4.3). */}
      <div className="flex items-center gap-1 shrink-0">
        <ItemRecordMenu onDelete={onDelete} onFreeLabel={onFreeLabel} />
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t("common:a11y.close")}
        >
          <X size={24} />
        </Button>
      </div>
    </div>
  );
}
