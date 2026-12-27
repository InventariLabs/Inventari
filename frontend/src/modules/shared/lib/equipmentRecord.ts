import type { Item } from "@/types";

/**
 * Whether the equipment register lists this record; decides whether it opens as
 * an asset and which verbs it is offered. Mirrors the backend's ownership
 * predicate, in its order.
 *
 * The category speaks first: under an ordinary category it is an ordinary
 * record whatever its metadata carries. Under no category the presence of the
 * module's namespace decides, not its value: `{"equipment": null}` is listed,
 * because a JSON null is not SQL NULL.
 */
export function isEquipmentRecord(item: Item): boolean {
  if (item.category) return item.category.context_tag === "equipment";
  return item.metadata?.equipment !== undefined;
}
