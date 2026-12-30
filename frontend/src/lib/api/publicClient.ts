import axios from "axios";
import i18next from "i18next";

import { readFileRefusal } from "./fileRefusal";
import { REQUEST_TIMEOUT_MS, allowForFiles } from "./timeouts";

/**
 * The HTTP client of a page without an account: no token, no refresh, no
 * redirect to the sign-in screen, and paths as the server has them
 * (`/public/<module>/…`).
 */
export const publicApi = axios.create({
  baseURL: "/",
  timeout: REQUEST_TIMEOUT_MS,
});

// The API's own refusals reach the reader word for word, so a public call
// carries the page's language the way the signed-in client does. Read at
// request time: this module is imported before i18n is initialized.
publicApi.interceptors.request.use((config) => {
  config.headers["Accept-Language"] = i18next.language || "en";
  return config;
});

publicApi.interceptors.request.use(allowForFiles);

publicApi.interceptors.response.use(undefined, async (error: unknown) => {
  await readFileRefusal(error);
  throw error;
});
