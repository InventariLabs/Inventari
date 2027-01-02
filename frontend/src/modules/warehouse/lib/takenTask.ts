/**
 * A task taken on the way to its scanning screen. The To do list claims a task
 * for whoever taps it on a phone, before the session starts; if the start then
 * fails, nobody is doing the work and the claim is given back.
 *
 * Module state: the claim is made on one page and settled on the next.
 */
const taken = new Map<string, () => void>();

/** Remembers how to give back the task of *documentId*, until its start. */
export function rememberTaken(documentId: string, giveBack: () => void) {
  taken.set(documentId, giveBack);
}

/** Settles the claim on *documentId* by how its session's start ended. */
export function settleTaken(documentId: string, started: boolean) {
  const giveBack = taken.get(documentId);
  taken.delete(documentId);
  if (!started) giveBack?.();
}
