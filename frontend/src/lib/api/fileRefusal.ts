import axios from "axios";

/**
 * Read a refusal that arrives as a file.
 *
 * Under `responseType: 'blob'` or `'arraybuffer'` axios hands the body over as a
 * Blob or as bytes, a JSON refusal (`{"detail": {"code", "message"}}`)
 * included. `extractApiError` and its siblings look for `detail` on an object,
 * so the body is unwrapped here, once for every call.
 *
 * Best effort: a body that is not JSON stays as it came, and the caller's
 * fallback is shown.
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
