/**
 * What the inventory module publishes to the modules that depend on it.
 *
 * `check:boundaries` counts every import of a module's internals as an edge;
 * this file is the one it lets through. A name is added here when a second
 * module needs it, and removing or renaming one is a breaking change for
 * them — the same rule the backend's `items_api` follows.
 */
// The category form, which equipment opens for its own category kind.
export { CategoryFormModal } from "./components/CategoryFormModal";
// The card a row of a list of products opens, with the row's name link, its
// click and which row is open, for a location's contents list.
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
export { useCreateItem } from "./hooks/useItemMutations";
export { useStockExit } from "./hooks/useStockExit";
// Whether a product counts as food, by the rule its form asks an expiry date
// by, for a module with something to say about food only.
export {
  useCountsAsFood,
  useFoodRule,
  type FoodSubject,
} from "./hooks/useCountsAsFood";
