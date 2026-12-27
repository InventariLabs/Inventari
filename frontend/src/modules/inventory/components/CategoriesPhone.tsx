import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/Badge";
import { CategoryAvatar } from "@/components/ui/CategoryAvatar";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { categoryLabel } from "@/lib/i18nHelpers";
import { PhoneList, PhoneListRow, PhoneListTop } from "@/module-sdk";
import { categoryGroupLabel } from "@/modules/inventory/utils/categoryGroups";
import { HiddenRecordsNotice } from "@/modules/shared/components/HiddenRecordsNotice";
import type { CategoryDTO } from "@/types";

interface CategoriesPhoneTopProps {
  search: string;
  onSearch: (value: string) => void;
  /** The group shown, or "ALL". */
  group: string;
  groups: string[];
  onGroup: (group: string) => void;
  total: number;
  hiddenCount: number;
}

export function CategoriesPhoneTop({
  search,
  onSearch,
  group,
  groups,
  onGroup,
  total,
  hiddenCount,
}: CategoriesPhoneTopProps) {
  const { t } = useTranslation(["categories", "items"]);
  return (
    <PhoneListTop
      search={{
        value: search,
        onChange: onSearch,
        placeholder: t("searchPlaceholder"),
      }}
      summary={t("count", { count: total })}
      hidden={
        hiddenCount > 0
          ? {
              label: t("items:hidden.countShort", { count: hiddenCount }),
              notice: (
                <HiddenRecordsNotice
                  message={t("hidden.inlineCount", { count: hiddenCount })}
                  actionLabel={t("hidden.openSettings")}
                />
              ),
            }
          : undefined
      }
      sheet={{
        activeCount: group === "ALL" ? 0 : 1,
        onClear: () => onGroup("ALL"),
        children: (
          <NativeSelect
            label={t("filterGroupLabel")}
            value={group}
            onChange={(e) => onGroup(e.target.value)}
          >
            <option value="ALL">{t("filterAllGroups")}</option>
            {groups.map((value) => (
              <option key={value} value={value}>
                {categoryGroupLabel(t, value)}
              </option>
            ))}
          </NativeSelect>
        ),
      }}
    />
  );
}

/** The categories on a phone: the name opens the form, the count the products. */
export function CategoryPhoneRows({
  categories,
  onOpen,
}: {
  categories: CategoryDTO[];
  /** Left out for an account that may only read. */
  onOpen?: (category: CategoryDTO) => void;
}) {
  const { t } = useTranslation("categories");
  return (
    <PhoneList data-testid="category-phone-list">
      {categories.map((category) => {
        const count = category.items_count;
        return (
          <PhoneListRow
            key={category.id}
            title={categoryLabel(t, category.code, category.name)}
            badges={
              category.is_active === false && (
                <Badge variant="outline">{t("archived")}</Badge>
              )
            }
            onOpen={onOpen && (() => onOpen(category))}
            leading={
              <span className="self-center">
                <CategoryAvatar
                  category={{ ...category, contextTag: category.context_tag }}
                  size="md"
                  shape="circle"
                />
              </span>
            }
            action={
              count != null && (
                <Link
                  to={`/inventory/items?category_id=${category.id}`}
                  aria-label={t("itemsCountAria", { count })}
                  className="flex min-h-touch min-w-touch items-center justify-end text-xs text-on-primary hover:underline"
                >
                  {/* One inline box: the flex link drops the space between
                      the number and its noun otherwise. */}
                  <span>
                    <span className="tabular-nums">{count}</span>{" "}
                    {t("itemsCount", { count })}
                  </span>
                </Link>
              )
            }
          />
        );
      })}
    </PhoneList>
  );
}
