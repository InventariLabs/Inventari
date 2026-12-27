/**
 * The notifications WebSocket (`/api/v1/ws/notifications`): each message invalidates
 * the notifications query.
 *
 * - Connects on mount when an access token is present.
 * - Reconnects with exponential backoff (1s, 2s, 4s, ..., capped at 30s) on any close
 *   but our own, a policy violation (1008) or a 4xxx code. After a 4xxx refusal it
 *   opens nothing until the app holds a different token.
 * - Disconnects on unmount and on `auth:logout`. On `auth:token-refreshed` it rebuilds
 *   the socket with the new token.
 *
 * The server side is `app/api/websocket.py:NotificationHub`, which forwards a user's
 * own messages; modules publish through `core_api.notifications.publish_async` after
 * their `db.commit()`.
 */

import { useEffect, useRef, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { tokenStore } from "@/lib/api/client";
import { queryKeys } from "@/hooks/queries/keys";

const WS_PATH = "/api/v1/ws/notifications";
/**
 * Offered just ahead of the token. A browser socket cannot set an `Authorization`
 * header, but its subprotocols travel in one (`Sec-WebSocket-Protocol`); a token in the
 * address would land in every access log on the way to the backend.
 */
const BEARER_SUBPROTOCOL = "bearer";
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

/**
 * Whether the notifications socket is open right now. `useNotifications` reads it to
 * stop polling while pushes arrive.
 */
let socketLive = false;
const liveListeners = new Set<() => void>();

function setSocketLive(next: boolean): void {
  if (socketLive === next) return;
  socketLive = next;
  liveListeners.forEach((listener) => listener());
}

function subscribeSocketLive(listener: () => void): () => void {
  liveListeners.add(listener);
  return () => liveListeners.delete(listener);
}

export function useNotificationsSocketLive(): boolean {
  return useSyncExternalStore(
    subscribeSocketLive,
    () => socketLive,
    () => false,
  );
}

function resolveWsUrl(): string {
  if (typeof window === "undefined") return "";
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const host = window.location.host;
  return `${proto}//${host}${WS_PATH}`;
}

/** Stable predicate: was this close intentional or recoverable? */
function shouldReconnect(event: CloseEvent): boolean {
  // Auth failures (4001/4003) and policy violation (1008) are not retryable.
  if (event.code === 4001 || event.code === 4003 || event.code === 1008) {
    return false;
  }
  // 4xxx codes are client errors; do not retry.
  if (event.code >= 4000 && event.code < 5000) return false;
  return true;
}

interface UseNotificationsWebSocketOptions {
  /** False during logout or before the token is available. */
  enabled?: boolean;
}

/** Mount once, at the AppShell level, so the socket stays open across route changes. */
export function useNotificationsWebSocket(
  options: UseNotificationsWebSocketOptions = {},
): void {
  const { enabled = true } = options;
  const queryClient = useQueryClient();
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Which socket is the live one. Each connect and each deliberate close moves it on,
   * so an event from a replaced socket cannot schedule a reconnect.
   */
  const generationRef = useRef(0);
  /**
   * The token a final refusal was about. No attempt goes out until the app holds a
   * different one: a refresh event that leaves the same token changes nothing.
   */
  const refusedTokenRef = useRef<string | null>(null);
  const enabledRef = useRef(enabled);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const token = tokenStore.get();
    if (!token) return;

    const closeSocket = () => {
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      // Moved on before the socket closes, so the close event that follows is not read
      // as a dropped connection.
      generationRef.current += 1;
      setSocketLive(false);
      const socket = socketRef.current;
      socketRef.current = null;
      if (!socket) return;
      // Closing a socket still in its handshake makes the browser log "WebSocket is
      // closed before the connection is established". Let it finish connecting, then
      // close it silently.
      if (socket.readyState === WebSocket.CONNECTING) {
        socket.addEventListener(
          "open",
          () => {
            try {
              socket.close();
            } catch {
              // best-effort cleanup
            }
          },
          { once: true },
        );
        return;
      }
      try {
        socket.close();
      } catch {
        // best-effort cleanup
      }
    };

    const connect = () => {
      if (!enabledRef.current) return;
      const currentToken = tokenStore.get();
      if (!currentToken) return;
      if (currentToken === refusedTokenRef.current) return;

      const socket = new WebSocket(resolveWsUrl(), [
        BEARER_SUBPROTOCOL,
        currentToken,
      ]);
      const generation = ++generationRef.current;
      socketRef.current = socket;

      socket.addEventListener("open", () => {
        if (generationRef.current !== generation) return;
        // Pushes sent while the socket was down were not delivered, and the poll that
        // covered the gap stops now: ask once for the gap.
        if (reconnectAttemptRef.current > 0) {
          queryClient.invalidateQueries({
            queryKey: queryKeys.notifications.all,
          });
        }
        reconnectAttemptRef.current = 0;
        refusedTokenRef.current = null;
        setSocketLive(true);
      });

      socket.addEventListener("message", (event) => {
        // Any payload means "something changed for this user": the server filters by
        // user id.
        if (typeof event.data === "string" && event.data.length > 0) {
          queryClient.invalidateQueries({
            queryKey: queryKeys.notifications.all,
          });
        }
      });

      socket.addEventListener("close", (event) => {
        // A replaced socket (logout, token rotation) fires its close after the new one
        // exists.
        if (generationRef.current !== generation) return;
        socketRef.current = null;
        setSocketLive(false);
        if (!enabledRef.current) return;
        if (!shouldReconnect(event)) {
          // Final for this credential: remember it, so a later event with the same
          // token cannot reopen the socket.
          if (event.code >= 4000 && event.code < 5000) {
            refusedTokenRef.current = currentToken;
          }
          return;
        }

        const attempt = reconnectAttemptRef.current + 1;
        reconnectAttemptRef.current = attempt;
        const delay = Math.min(
          RECONNECT_MAX_MS,
          RECONNECT_BASE_MS * 2 ** Math.min(attempt - 1, 5),
        );
        reconnectTimerRef.current = setTimeout(connect, delay);
      });

      socket.addEventListener("error", () => {
        // The close handler will fire right after — reconnect logic lives there.
      });
    };

    connect();

    const handleLogout = () => closeSocket();
    const handleTokenRefreshed = () => {
      closeSocket();
      if (enabledRef.current) connect();
    };
    window.addEventListener("auth:logout", handleLogout);
    window.addEventListener("auth:token-refreshed", handleTokenRefreshed);

    return () => {
      window.removeEventListener("auth:logout", handleLogout);
      window.removeEventListener("auth:token-refreshed", handleTokenRefreshed);
      closeSocket();
    };
  }, [enabled, queryClient]);
}
