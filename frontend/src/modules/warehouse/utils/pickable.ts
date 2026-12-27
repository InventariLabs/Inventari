/** A dispatch a picking session can open over: confirmed and unpicked (a
 * recorded pick makes `next_action` pack or complete). Shared by the list's
 * selection bar and the floor queue. */
export function isPickable(doc: {
  type?: string | null;
  status?: string | null;
  next_action?: string | null;
}) {
  return (
    (doc.type === "OUT" || doc.type === "INTERNAL_OUT") &&
    doc.status === "CONFIRMED" &&
    doc.next_action !== "pack" &&
    doc.next_action !== "complete"
  );
}
