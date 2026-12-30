import type { InternalAxiosRequestConfig } from "axios";

/** A request with no answer by now counts as lost, like a dropped connection. */
export const REQUEST_TIMEOUT_MS = 30_000;

/**
 * For what is long by nature: a file in either direction, or an answer an AI
 * model writes. A route of that kind passes it as `timeout`.
 */
export const LONG_REQUEST_TIMEOUT_MS = 10 * 60_000;

/** An upload or a download gets the long limit without its caller asking. */
export function allowForFiles(
  config: InternalAxiosRequestConfig,
): InternalAxiosRequestConfig {
  const carriesFile =
    config.data instanceof FormData ||
    config.responseType === "blob" ||
    config.responseType === "arraybuffer";
  if (carriesFile && config.timeout === REQUEST_TIMEOUT_MS) {
    config.timeout = LONG_REQUEST_TIMEOUT_MS;
  }
  return config;
}
