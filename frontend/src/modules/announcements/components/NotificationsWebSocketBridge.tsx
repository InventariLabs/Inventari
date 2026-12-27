/**
 * Owns the notification WebSocket's lifetime. Mounted once in AppShell, so the socket
 * stays open across route changes; renders nothing.
 */
import { useNotificationsWebSocket } from "@/modules/announcements/hooks/useNotificationsWebSocket";

export default function NotificationsWebSocketBridge(): null {
  useNotificationsWebSocket();
  return null;
}
