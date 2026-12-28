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

/**
 * For a download that asked for a blob: a refusal body the client left as a
 * Blob (it is not labelled JSON) becomes the refusal's `detail`.
 */
export async function unwrapBlobError(error: unknown): Promise<never> {
  if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
    const text = await error.response.data.text();
    try {
      error.response.data = JSON.parse(text);
    } catch {
      error.response.data = { detail: text };
    }
  }
  throw error;
}

/**
 * For a request that asked for text: the refusal body arrives as an unparsed
 * string, which no reader of `detail` can see into. A body that is not JSON
 * stays as it came.
 */
export function unwrapTextError(error: unknown): never {
  if (axios.isAxiosError(error) && typeof error.response?.data === "string") {
    try {
      error.response.data = JSON.parse(error.response.data);
    } catch {
      // The caller's fallback covers it.
    }
  }
  throw error;
}
