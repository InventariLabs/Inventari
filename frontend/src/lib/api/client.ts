import axios from "axios";
import type { InternalAxiosRequestConfig } from "axios";
import i18next from "i18next";

import {
  SessionEndedError,
  apiErrorStatus,
  isServerRefusal,
} from "@/lib/errors";
import {
  goToProvider,
  noteUnsavedWork,
  offerSignIn,
  signInAgainUrl,
  withdrawSignInOffer,
} from "@/lib/signInAgain";
import { useFormGuardStore } from "@/store/formGuardStore";

import { readFileRefusal } from "./fileRefusal";
import { REQUEST_TIMEOUT_MS, allowForFiles } from "./timeouts";

declare module "axios" {
  interface AxiosRequestConfig {
    /**
     * Set on a POST that computes an answer and saves nothing: when the
     * session has ended behind it, the user is not told that their work was
     * lost. A module marks its own routes with this instead of adding to
     * `READ_ONLY_POST_ENDPOINTS` below.
     */
    readOnly?: boolean;
  }
}

const API_BASE_URL = "/api/v1";

// Kept in module memory only, never in localStorage, where an XSS could read
// it. The refresh token is in an HttpOnly cookie the backend sets.
let _accessToken: string | null = null;

// Set when a refresh round has ended the session, cleared by the next token.
// Without it a request still in flight whose 401 arrives after that round
// would open a round of its own and announce the same end again.
//   signedOut: the sign-in screen is the way on.
//   leaving:   the browser is on its way to the sign-in provider.
//   held:      the provider is owed a sign-in, and the page stays because a
//              form on it holds unsaved work; the sign-in opens beside it.
let _ended: "signedOut" | "leaving" | "held" | null = null;
// Where a held page signs in, when it last asked for a token, and whether it
// had asked before.
let _held: { startUrl: string; askedAt: number; again: boolean } | null = null;
// Whether a form held unsaved work when that round signed the person out. The
// sign-in that follows unmounts the form, and a request answered after that
// still has to say the work was not kept.
let _endedOverWork = false;
// Whose the last access token was. It outlives the token, so a held page knows
// whose form it keeps.
let _person: string | null = null;

// Reads on a held page ask at most this often whether somebody has signed in:
// the refresh is limited by address, which a whole office shares.
const HELD_READ_PAUSE_MS = 10_000;

/** The account an access token was issued to; null when it does not say. */
function personOf(token: string): string | null {
  try {
    const body = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return (JSON.parse(atob(body)) as { sub?: string }).sub ?? null;
  } catch {
    return null;
  }
}

function release(): void {
  if (_held) withdrawSignInOffer();
  _held = null;
}

export const tokenStore = {
  get: () => _accessToken,
  set: (token: string) => {
    _accessToken = token;
    _person = personOf(token);
    _ended = null;
    _endedOverWork = false;
    release();
  },
  clear: () => {
    _accessToken = null;
    // A sign-out by hand gives up the form the page was held for.
    if (_ended === "held") _ended = "signedOut";
    release();
  },
};

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
  withCredentials: true,
  timeout: REQUEST_TIMEOUT_MS,
});

/**
 * Auth, language, and the one header an upload must not carry. Exported for
 * its test: jsdom's XHR puts no real multipart body on the wire, so a round
 * trip through the mock server cannot check it.
 */
export const applyRequestHeaders = <T extends InternalAxiosRequestConfig>(
  config: T,
): T => {
  const token = tokenStore.get();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  config.headers["Accept-Language"] = i18next.language || "en";

  // This instance declares JSON, and axios reads that header before the body:
  // under it a FormData payload goes through `formDataToJSON`, where a File
  // vanishes, and the server answers 422 about a file the user did pick.
  // Without the header the browser writes the multipart one, boundary
  // included, which no hand-written `multipart/form-data` can carry.
  if (config.data instanceof FormData) {
    config.headers.delete("Content-Type");
  }
  return config;
};

// Add auth token and language to requests
api.interceptors.request.use(applyRequestHeaders);
api.interceptors.request.use(allowForFiles);

// Queue for concurrent requests during refresh
let isRefreshing = false;
let failedQueue: {
  resolve: (token: string) => void;
  reject: (err: unknown) => void;
}[] = [];

const processQueue = (error: unknown, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token!);
    }
  });
  failedQueue = [];
};

/**
 * POST routes that compute an answer and write nothing: they are POSTs because
 * the input is a body. Any other such route sets `readOnly: true` in its
 * request config.
 */
const READ_ONLY_POST_ENDPOINTS = new Set([
  "png",
  "preview",
  "scope-preview",
  "analyze",
  "extract",
  "extract-nutrition",
]);

type SentRequest = { method?: string; url?: string; readOnly?: boolean };

function savesNothing(request: SentRequest | undefined): boolean {
  const method = (request?.method ?? "get").toLowerCase();
  const lastSegment = (request?.url ?? "").split("?")[0].split("/").pop() ?? "";
  return (
    method === "get" ||
    method === "head" ||
    method === "options" ||
    (method === "post" &&
      (request?.readOnly === true || READ_ONLY_POST_ENDPOINTS.has(lastSegment)))
  );
}

const holdsUnsavedWork = () => useFormGuardStore.getState().dirtyForm !== null;

/**
 * What a request is told when its session is over: that the session ended and,
 * where something is lost, that the work was not saved. That is a request that
 * was going to save, or any request while a form holds unsaved work (or held
 * it when the session ended), because the sign-in throws the form away. A held
 * page keeps its form, so there a save is only told to wait for the sign-in.
 */
function sessionEndedError(
  request: SentRequest | undefined,
): SessionEndedError {
  const reads = savesNothing(request);
  if (_ended === "held") {
    return new SessionEndedError(
      reads
        ? i18next.t("common:errors.sessionEndedRead")
        : i18next.t("common:errors.sessionEndedHeld"),
    );
  }
  if (_ended === "leaving" && !reads) noteUnsavedWork();
  return new SessionEndedError(
    !reads
      ? i18next.t("common:errors.sessionEnded")
      : _endedOverWork || holdsUnsavedWork()
        ? i18next.t("common:errors.sessionEndedReadUnsaved")
        : i18next.t("common:errors.sessionEndedRead"),
  );
}

/**
 * Whether a refused request may ask for a new token, or wait for the round
 * already asking. Once the session has ended nothing asks, except on a held
 * page, where somebody may have signed in beside it: a request sent since then
 * (it carries no token) asks again.
 */
function mayAskForToken(request: InternalAxiosRequestConfig): boolean {
  if (isRefreshing || _ended === null) return true;
  if (!_held || request.headers.Authorization) return false;
  return (
    !savesNothing(request) ||
    !holdsUnsavedWork() ||
    Date.now() - _held.askedAt >= HELD_READ_PAUSE_MS
  );
}

/**
 * Ends the session after a refused refresh. `startUrl` is where the sign-in
 * provider is owed a new sign-in; null leads to the sign-in screen. The app
 * never leaves over unsaved work by itself, so no reader can decline the trip
 * and be left on a page with no way on.
 */
function endSession(startUrl: string | null): void {
  const unsaved = holdsUnsavedWork();
  if (startUrl !== null && unsaved) {
    _accessToken = null;
    _ended = "held";
    _held = { startUrl, askedAt: Date.now(), again: _held !== null };
    return;
  }
  tokenStore.clear();
  _ended = startUrl === null ? "signedOut" : "leaving";
  _endedOverWork = unsaved;
}

/** Takes the person where the session that ended under `request` goes on. */
function leadOn(startUrl: string | null, request: SentRequest): void {
  // No sign-out on the way to the provider: unmounting the screen would drop
  // the unsaved counts the tab keeps for the way back.
  if (startUrl === null) window.dispatchEvent(new CustomEvent("auth:logout"));
  else if (!_held) goToProvider(startUrl);
  // A read in the background does not bring back an offer already made.
  else if (!_held.again || !savesNothing(request)) offerSignIn(startUrl);
}

// Handle 401 errors with Silent Refresh
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    // Before any branch reads the error: a refusal behind a file route is JSON
    // inside a Blob or bytes, and no later reader should have to know.
    await readFileRefusal(error);
    const originalRequest = error.config;

    // Prevent infinite loop if refresh endpoint itself returns 401
    if (originalRequest.url === "/auth/refresh") {
      return Promise.reject(error);
    }

    // A 401 from the sign-in form answers the credentials just typed: there is
    // no session to refresh, and a refused refresh would replace the form's
    // own "invalid credentials" sentence.
    if (originalRequest.url === "/auth/login") {
      return Promise.reject(error);
    }

    if (error.response?.status === 401 && !originalRequest._retry) {
      if (!mayAskForToken(originalRequest)) {
        return Promise.reject(sessionEndedError(originalRequest));
      }
      if (isRefreshing) {
        return new Promise<string>((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return api(originalRequest);
          })
          .catch((err) => {
            // Worded by what this request was doing, not by what the one that
            // started the refresh was.
            return Promise.reject(
              err instanceof SessionEndedError
                ? sessionEndedError(originalRequest)
                : err,
            );
          });
      }

      originalRequest._retry = true;
      isRefreshing = true;
      const held = _held;
      let startUrl: string | null = null;

      try {
        // Bare axios, so this call does not re-enter the 401 handling above.
        // Its refusal surfaces in toasts, so the language header the request
        // interceptor would have added is added by hand.
        const { data } = await axios.post<{ access_token?: string }>(
          `${API_BASE_URL}/auth/refresh`,
          {},
          {
            withCredentials: true,
            headers: { "Accept-Language": i18next.language || "en" },
            // Every request that met a 401 waits for this one.
            timeout: REQUEST_TIMEOUT_MS,
          },
        );
        const access_token = data?.access_token;
        if (!access_token) {
          // 204: there is no session to refresh. The catch below reads this
          // error as a refusal and is the only place that clears the token
          // and announces the sign-out.
          throw sessionEndedError(originalRequest);
        }
        if (held && personOf(access_token) !== _person) {
          // Somebody else signed in beside this page: its form must not be
          // saved in their name, and signing out would end their session.
          startUrl = held.startUrl;
          throw sessionEndedError(originalRequest);
        }
        tokenStore.set(access_token);
        // Lets the WebSocket bridge rebuild its connection with the new token
        // instead of staying on the expired one.
        window.dispatchEvent(new CustomEvent("auth:token-refreshed"));
        processQueue(null, access_token);
        originalRequest.headers.Authorization = `Bearer ${access_token}`;
        return api(originalRequest);
      } catch (caught) {
        startUrl ??= signInAgainUrl(caught);
        // Only the server's own refusal (4xx) ends the session. A refresh that
        // got no answer is an outage: the token may still be good when the
        // server returns. On a held page a 429 is one too: it refuses the
        // pace, and signing out would drop the form.
        const refused =
          isServerRefusal(caught) && !(held && apiErrorStatus(caught) === 429);
        if (refused) endSession(startUrl);
        // The caller whose request started this is told that the session
        // ended, not the refusal's raw sentence or its own generic failure.
        const refreshError = refused
          ? sessionEndedError(originalRequest)
          : caught;
        processQueue(refreshError, null);
        if (refused) leadOn(startUrl, originalRequest);
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }
    return Promise.reject(error);
  },
);

/**
 * The offset envelope a list endpoint answers with — `PaginatedResponse` in
 * `backend/app/schemas/pagination.py`, described in
 * `docs/subsystems/PAGINATION.md`.
 */
export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

/** The largest page a list endpoint serves (`le=200` on its `limit`). */
const PAGE_LIMIT = 200;

/**
 * Every row of a paged list, read one page after another: for a reader that
 * needs the whole set (a picker, a settings table, a location tree), which the
 * first page alone would quietly cut at the default page size.
 */
export async function getEveryPage<T>(
  url: string,
  params?: object,
): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data } = await api.get<Page<T>>(url, {
      params: { ...params, limit: PAGE_LIMIT, offset: rows.length },
    });
    rows.push(...data.items);
    if (!data.has_more || data.items.length === 0) return rows;
  }
}
