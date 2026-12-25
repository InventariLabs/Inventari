import { create } from "zustand";
import { persist } from "zustand/middleware";

/** What the user chose. "system", the default, follows `prefers-color-scheme`. */
export type ThemeMode = "light" | "dark" | "system";

/** What is actually on screen once "system" has been resolved. */
export type ResolvedTheme = "light" | "dark";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function darkMediaQuery(): MediaQueryList | null {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return null;
  }
  return window.matchMedia(DARK_QUERY);
}

function resolveMode(mode: ThemeMode): ResolvedTheme {
  if (mode !== "system") return mode;
  return darkMediaQuery()?.matches ? "dark" : "light";
}

/** `--surface-card` of each theme: the top bar the status bar stands on. */
const STATUS_BAR: Record<ResolvedTheme, string> = {
  light: "#ffffff",
  dark: "#27272a",
};

function applyThemeToDOM(resolved: ResolvedTheme): void {
  if (resolved === "dark") {
    document.documentElement.classList.add("dark");
  } else {
    document.documentElement.classList.remove("dark");
  }
  // Both tags of index.html, so a theme chosen here wins over the system's.
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute("content", STATUS_BAR[resolved]));
}

interface ThemeState {
  mode: ThemeMode;
  /** Derived from `mode`; never persisted, because the system may have changed. */
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      mode: "system" as ThemeMode,
      resolved: "light" as ResolvedTheme,
      setMode: (mode: ThemeMode) => {
        const resolved = resolveMode(mode);
        applyThemeToDOM(resolved);
        set({ mode, resolved });
      },
    }),
    {
      name: "inventari-theme",
      partialize: (state) => ({ mode: state.mode }),
      // The mode is resolved here, not in onRehydrateStorage: storage is
      // synchronous, so zustand rehydrates while create() is still running, and
      // a callback that names `useThemeStore` there hits its temporal dead zone
      // and leaves `resolved` wrong.
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<Pick<ThemeState, "mode">>;
        const mode = stored.mode ?? current.mode;
        const resolved = resolveMode(mode);
        applyThemeToDOM(resolved);
        return { ...current, mode, resolved };
      },
      onRehydrateStorage: () => (_state, error) => {
        // persist reports a failed hydration only here.
        if (error) {
          console.error("[themeStore] theme rehydration failed:", error);
        }
      },
    },
  ),
);

/**
 * Keeps the interface in step with the system while the user is on "system".
 * Returns an unsubscribe function. Call once at start-up.
 */
export function watchSystemTheme(): () => void {
  const mql = darkMediaQuery();
  if (!mql) return () => {};

  const onChange = (event: MediaQueryListEvent) => {
    if (useThemeStore.getState().mode !== "system") return;
    const resolved: ResolvedTheme = event.matches ? "dark" : "light";
    applyThemeToDOM(resolved);
    useThemeStore.setState({ resolved });
  };

  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}
