/**
 * Two shelves called "Shelf A", in two rooms of one store: only their paths
 * tell them apart.
 */
export const SAME_NAMED_SHELVES = [
  { id: "main", name: "Main Store", parent_id: null },
  { id: "room-1", name: "Room 1", parent_id: "main" },
  { id: "room-2", name: "Room 2", parent_id: "main" },
  { id: "shelf-1", name: "Shelf A", parent_id: "room-1" },
  { id: "shelf-2", name: "Shelf A", parent_id: "room-2" },
];
