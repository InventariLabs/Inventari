import { useLocation } from "react-router-dom";

/**
 * Back target for a screen entered from another module via `state={{ backTo }}`.
 * Only in-app paths count: any navigation can write router state.
 */
export function useReturnTarget(): string | undefined {
  const state = useLocation().state as { backTo?: unknown } | null;
  const target = state?.backTo;
  return typeof target === "string" &&
    target.startsWith("/") &&
    !target.startsWith("//")
    ? target
    : undefined;
}
