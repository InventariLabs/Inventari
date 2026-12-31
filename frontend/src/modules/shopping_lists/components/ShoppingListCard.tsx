import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Trash2, Edit2, ArrowRight, Check } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils";
import type { ShoppingList } from "@/modules/shopping_lists/types/shopping";
import type { ShoppingListPreview } from "@/modules/shopping_lists/hooks/useShoppingLists";
import { formatPercentLocale } from "@/utils/formatters";

interface ShoppingListCardProps {
  list: ShoppingList;
  stats: ShoppingListPreview;
  editingName: string | null;
  newName: string;
  /** Where the card leads — a URL, because the whole card is a link. */
  to: string;
  onSetNewName: (name: string) => void;
  onStartEditName: () => void;
  onSaveName: () => void;
  onDeleteRequest: () => void;
  /** Whether to offer renaming and deleting the list. */
  canWrite?: boolean;
}

export function ShoppingListCard({
  list,
  stats,
  editingName,
  newName,
  to,
  onSetNewName,
  onStartEditName,
  onSaveName,
  onDeleteRequest,
  canWrite = true,
}: ShoppingListCardProps) {
  const { t } = useTranslation("shopping_lists");
  const progress = stats.total > 0 ? (stats.purchased / stats.total) * 100 : 0;
  const rest = stats.total - stats.names.length;
  const isEditingName = editingName === list.id;

  return (
    <Card
      data-testid="shopping-list-card"
      hoverable
      className="group relative flex flex-col p-6 overflow-hidden border border-border hover:border-accent-200 focus-within:border-accent-300"
    >
      <div className="flex-1 flex flex-col">
        <div className="flex-1">
          {isEditingName ? (
            <div className="flex gap-2 mb-4 md:mb-6">
              <Input
                aria-label={t("shopping_lists:card.editName")}
                value={newName}
                maxLength={255}
                onChange={(e) => onSetNewName(e.target.value)}
                autoFocus
                onKeyDown={(e) => e.key === "Enter" && onSaveName()}
              />
              <Button
                variant="primary"
                size="icon"
                onClick={onSaveName}
                aria-label={t("card.saveName")}
              >
                <Check size={20} />
              </Button>
            </div>
          ) : (
            <>
              <div className="flex justify-between items-start gap-2 mb-4">
                <div className="row-name">
                  <h2 className="text-sm font-semibold text-on group-hover:text-accent-700 transition-colors leading-tight mb-1">
                    {/* The card's one destination, stretched over it by a
                        pseudo-element (§2.3a): a link takes focus and is read by a
                        screen reader, unlike a clickable div. */}
                    <Link
                      to={to}
                      className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 rounded-sm"
                    >
                      {list.name}
                    </Link>
                  </h2>
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={progress === 100 ? "success" : "secondary"}
                      className="text-[10px]"
                    >
                      {stats.purchased} / {stats.total} {t("detail.purchased")}
                    </Badge>
                    {progress === 100 && (
                      <Badge variant="success" className="text-[10px]">
                        {t("completed")}
                      </Badge>
                    )}
                  </div>
                </div>
                {/* Above the stretched link, which would otherwise cover the
                    trigger. Renaming and deleting act on the record, so they sit
                    behind "⋯". */}
                {canWrite && (
                  <div className="relative z-10 shrink-0">
                    <ActionMenu
                      label={t("card.actionsFor", { name: list.name })}
                      actions={[
                        {
                          id: "rename",
                          label: t("card.editName"),
                          icon: <Edit2 size={16} />,
                          onSelect: onStartEditName,
                        },
                        {
                          id: "delete",
                          label: t("card.deleteList"),
                          icon: <Trash2 size={16} />,
                          onSelect: onDeleteRequest,
                          destructive: true,
                        },
                      ]}
                    />
                  </div>
                )}
              </div>

              <div className="mt-4 md:mt-6 flex items-center gap-2">
                <div className="flex-1 h-2 bg-surface-raised rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-700 rounded-full ${progress === 100 ? "bg-accent-500" : "bg-accent-400"}`}
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <span className="text-[10px] font-medium text-on-muted w-8 text-right">
                  {formatPercentLocale(Math.round(progress), 0)}
                </span>
              </div>
            </>
          )}
        </div>

        <div className="mt-5 md:mt-8 flex items-center justify-between">
          {/* Names rather than product icons: identical boxes in overlapping circles
              say nothing about the list and look like avatars. */}
          <p className="min-w-0 flex-1 pr-3 truncate text-xs text-on-muted">
            {stats.names.length > 0
              ? stats.names.join(", ")
              : t("card.emptyPreview")}
            {rest > 0 && (
              <span className="ml-1 font-semibold text-on-secondary">
                {t("card.morePreview", { count: rest })}
              </span>
            )}
          </p>
          {/* The title's destination again, for the pointer; hidden from assistive
              technology, which would announce the card twice (§2.3a). */}
          <Link
            to={to}
            tabIndex={-1}
            aria-hidden="true"
            className={cn(
              buttonVariants({ variant: "outline", size: "contentSm" }),
              // Sentence case, medium weight: uppercase marks a column header or a
              // status, and "Open" must not outweigh the card's name. A touch screen
              // has no hover to draw the button's edge, so it carries one.
              "relative z-10 px-5 max-md:h-control-sm md:h-10 text-xs font-medium text-on shadow-sm hover:bg-accent-600 hover:text-white transition-all duration-300",
            )}
          >
            {t("actions.open")}
            <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    </Card>
  );
}
