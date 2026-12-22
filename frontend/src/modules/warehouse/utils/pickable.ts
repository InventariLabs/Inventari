/** A dispatch a picking session can be opened over: confirmed, leaving the
 *  warehouse and still to be picked — once a pick is recorded, the server's
 *  next action for it is to pack or complete. The document list's selection
 *  bar and the floor's queue ask the same question, so they ask it here. */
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
