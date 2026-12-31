/**
 * What the inventory module publishes to modules that depend on it: the one file
 * `check:boundaries` lets through. A name is added when a second module needs it;
 * removing or renaming one breaks them.
 */
// The category form, which equipment opens for its own category kind.
export { CategoryFormModal } from "./components/CategoryFormModal";
// The product card, the row's name link and click, and the open row, for a location's
// contents list.
export { default as ProductCard } from "./components/ProductCard";
export { openOnRowClick, ProductNameLink } from "./components/productRow";
export { useOpenRow } from "./hooks/useOpenRow";
// How a row of a record's history reads, for the asset card's own timeline.
export { historyLines, idsIn, importTitle } from "./utils/historyChanges";
export { getQuantityChangeIcon as historyAction } from "./components/items/ItemHistoryTimeline";
// Whether this organization is shown the movement ledger at all.
export { recordsMovements } from "./constants/movementModules";
// The item search and create a count uses for an item it did not expect.
export { useItemSearch } from "./hooks/useItems";
export { useCreateItem, useUpdateItem } from "./hooks/useItemMutations";
export { useStockExit } from "./hooks/useStockExit";
// Whether a product counts as food, by the rule of the form's expiry date.
export {
  useCountsAsFood,
  useFoodRule,
  type FoodSubject,
} from "./hooks/useCountsAsFood";
