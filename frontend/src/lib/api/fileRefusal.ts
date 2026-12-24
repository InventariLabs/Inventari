import axios from "axios";

/**
 * A refusal that arrives as a file.
 *
 * `responseType: 'blob'` or `'arraybuffer'` tells axios to hand the body over
 * as a Blob or as bytes whatever the server sent it as, and a route that
 * answers with a file refuses in JSON like any other route: FastAPI writes
 * `{"detail": {"code", "message"}}` — a sentence translated into the language
 * the request asked for — and it lands in `error.response.data` unread. Every
 * reader of a failed request (`extractApiError` and its field/rows siblings)
 * looks for `detail` on an object, finds none there, and hands the reader the
 * caller's fallback.
 *
 * So the body is un-wrapped here, once, rather than at each call site that
 * asks for a file: a call site does not know its refusal could arrive as one.
 * Best-effort on purpose — a body that does not read as JSON stays as it came,
 * where the caller's fallback is a better sentence than a parse error, and a
 * body whose media type is not JSON is not a sentence at all.
 */
export async function readFileRefusal(error: unknown): Promise<void> {
  if (!axios.isAxiosError(error)) return;
  const response = error.response;
  if (!response) return;

  const body: unknown = response.data;
  if (!(body instanceof Blob || body instanceof ArrayBuffer)) return;
  // Bytes carry no media type of their own; the answer's header names it.
  const type =
    body instanceof Blob
      ? body.type
      : String(response.headers["content-type"] ?? "");
  if (!type.includes("json")) return;

  try {
    const text =
      body instanceof Blob ? await body.text() : new TextDecoder().decode(body);
    response.data = JSON.parse(text) as unknown;
  } catch {
    // Left as it came in.
  }
}
