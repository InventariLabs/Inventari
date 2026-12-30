import { api } from "@/lib/api/client";
import { isUnreachableError } from "@/lib/errors";
import { newUuid } from "@/lib/uuid";

/**
 * How long a key whose answer was lost waits for the same request again. It
 * stays well inside the day the server keeps an answer for its key: a key sent
 * after that would write a second time.
 */
const PARKED_FOR_MS = 10 * 60 * 1000;

/** Keys whose answer was lost, by the request they were sent with. */
const parked = new Map<string, { key: string; since: number }>();

/**
 * Send a write under an `Idempotency-Key` of its own and return the answer.
 *
 * Every call is a new intent with a new key, so two identical scans are two
 * writes, even while the first is on its way. Only a lost answer (the network
 * dropped, a proxy stood in for a stopped server) parks the key: the same
 * request sent again within `PARKED_FOR_MS` goes under it, and the server
 * answers with what the first one did. Any answer retires the key, a refusal
 * included, because the server keeps nothing for a refused write.
 */
async function send<T>(
  method: "post" | "patch",
  url: string,
  data: unknown,
  params?: Record<string, unknown>,
): Promise<T> {
  const request = JSON.stringify([method, url, params ?? {}, data ?? null]);
  const waiting = parked.get(request);
  parked.delete(request);
  const key =
    waiting && Date.now() - waiting.since < PARKED_FOR_MS
      ? waiting.key
      : newUuid();
  try {
    const response = await api.request<T>({
      method,
      url,
      data,
      params,
      headers: { "Idempotency-Key": key },
    });
    return response.data;
  } catch (error) {
    if (isUnreachableError(error)) {
      parked.set(request, { key, since: Date.now() });
    }
    throw error;
  }
}

/**
 * The writes that go through `send`, named like the client's own methods, so
 * the route check reads the path in `writeOnce.post(url, body)` as it does in
 * `api.post`.
 */
export const writeOnce = {
  post: <T>(url: string, data: unknown, params?: Record<string, unknown>) =>
    send<T>("post", url, data, params),
  patch: <T>(url: string, data: unknown) => send<T>("patch", url, data),
};

/**
 * Drop every parked key: the server reads a key with the user who sent it,
 * and the next identity on this device would be refused for reusing one.
 */
export function forgetLostAnswers(): void {
  parked.clear();
}
