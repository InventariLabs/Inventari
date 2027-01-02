/** Where to receive through a receipt: a confirmed one opens on its receiving
 * session, a draft on its own page. */
export function receiptPath(receipt: { id: string; status: string }): string {
  const path = `/warehouse/documents/${receipt.id}`;
  return receipt.status === "CONFIRMED" ? `${path}#receive` : path;
}
