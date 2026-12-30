import type {
  DocumentCreate,
  WarehouseDocument,
} from "@/modules/warehouse/types";
import { newUuid } from "@/module-sdk";

/** A press: the body that identifies it and the key the server remembers. */
export type Press = { key: string; body: string };

/**
 * Sends a press under its key. The key lives while the answer is owed (a retry
 * gets the document the first send made) and is retired once it arrives, so the
 * same goods again are a new delivery.
 */
export async function sendOnePress(
  press: { current: Press | null },
  data: DocumentCreate,
  send: (key: string) => Promise<WarehouseDocument>,
): Promise<WarehouseDocument> {
  const body = JSON.stringify(data);
  if (press.current?.body !== body) {
    press.current = { key: newUuid(), body };
  }
  const answer = await send(press.current.key);
  press.current = null;
  return answer;
}
