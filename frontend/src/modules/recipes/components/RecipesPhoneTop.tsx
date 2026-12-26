import type { ReactNode } from "react";
import { FolderPlus, Pencil, Trash2 } from "lucide-react";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/Button";
import type {
  ListControlBarSearchProps,
  ListControlBarSecondaryFilter,
} from "@/components/ui/ListControlBar";
import { NativeSelect, PhoneListTop } from "@/module-sdk";
import type { RecipeCollection } from "@/modules/recipes/types/core";
import type { CollectionManager } from "./CollectionsPanel";

export type RecipeSort = "newest" | "name";
export type RecipesTab = "all" | "available" | "favorites";

interface RecipesPhoneTopProps {
  /** Whether the book holds enough to search and filter. */
  controlsVisible: boolean;
  search: ListControlBarSearchProps;
  chips: ListControlBarSecondaryFilter[];
  /** How many recipes there are; absent when the read failed. */
  total?: number;
  tab: RecipesTab;
  sort: RecipeSort;
  onSort: (sort: RecipeSort) => void;
  collections: CollectionFieldProps;
  tagCount: number;
  /** The tags to filter by. */
  children: ReactNode;
  onClear: () => void;
  t: TFunction;
}

/**
 * The recipe book's search and filters on a phone. The chips are the four
 * views of the book; the order, the collection and the tags are in the sheet.
 */
export function RecipesPhoneTop({
  controlsVisible,
  search,
  chips,
  total,
  tab,
  sort,
  onSort,
  collections,
  tagCount,
  children,
  onClear,
  t,
}: RecipesPhoneTopProps) {
  // A book with collections and no recipe left keeps the way to manage them.
  if (!controlsVisible && collections.tree.length === 0) return null;
  // Only the whole book is narrowed by a collection, and the server orders
  // what is on the shelf by itself.
  const collection = tab === "all" ? collections.active : null;
  const ordered = tab !== "available";
  const count =
    total === undefined
      ? undefined
      : t("recipes:filters.recipes", { count: total });
  const sortLabels: Record<RecipeSort, string> = {
    newest: t("recipes:filters.sort_newest"),
    name: t("recipes:filters.sort_name"),
  };
  const summary =
    count === undefined
      ? undefined
      : collection
        ? `${collection.name}: ${count}`
        : count;
  return (
    <PhoneListTop
      search={search}
      chips={chips}
      summary={summary}
      sortLabel={ordered ? sortLabels[sort] : undefined}
      sheet={{
        activeCount: tagCount + (collection ? 1 : 0),
        onClear,
        children: (
          <>
            {ordered && (
              <NativeSelect
                label={t("common:phoneList.order")}
                value={sort}
                onChange={(e) => onSort(e.target.value as RecipeSort)}
              >
                <option value="newest">{sortLabels.newest}</option>
                <option value="name">{sortLabels.name}</option>
              </NativeSelect>
            )}
            {tab === "all" && <CollectionField {...collections} t={t} />}
            {children}
          </>
        ),
      }}
    />
  );
}

interface CollectionFieldProps {
  tree: RecipeCollection[];
  active: RecipeCollection | null;
  onSelect: (id: string | null) => void;
  manager: CollectionManager;
  /** Whether to offer creating, renaming and deleting. */
  canWrite: boolean;
}

/** The tree as one list, each collection after the one that holds it. */
function flatten(
  nodes: RecipeCollection[],
  depth = 0,
): { collection: RecipeCollection; depth: number }[] {
  return nodes.flatMap((collection) => [
    { collection, depth },
    ...flatten(collection.children, depth + 1),
  ]);
}

/** The collection to show, and what can be done to the collections. */
function CollectionField({
  tree,
  active,
  onSelect,
  manager,
  canWrite,
  t,
}: CollectionFieldProps & { t: TFunction }) {
  // The first collection is made from the page's header.
  if (tree.length === 0) return null;
  return (
    <div className="space-y-2">
      <NativeSelect
        label={t("recipes:collections.field")}
        value={active?.id ?? ""}
        onChange={(e) => onSelect(e.target.value || null)}
      >
        <option value="">{t("recipes:collections.all_recipes")}</option>
        {flatten(tree).map(({ collection, depth }) => (
          <option key={collection.id} value={collection.id}>
            {"– ".repeat(depth)}
            {collection.icon ? `${collection.icon} ` : ""}
            {collection.name}
          </option>
        ))}
      </NativeSelect>
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          {active && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                leftIcon={<Pencil size={16} />}
                onClick={() => manager.openRename(active)}
              >
                {t("recipes:collections.rename")}
              </Button>
              <Button
                type="button"
                variant="ghostDanger"
                size="sm"
                leftIcon={<Trash2 size={16} />}
                onClick={() => manager.setDeleteTarget(active)}
              >
                {t("recipes:collections.delete")}
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            leftIcon={<FolderPlus size={16} />}
            onClick={manager.openCreate}
          >
            {t("recipes:collections.new_collection")}
          </Button>
        </div>
      )}
    </div>
  );
}
