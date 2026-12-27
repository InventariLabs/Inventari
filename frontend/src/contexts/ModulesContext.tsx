import React, {
  createContext,
  useContext,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { logger } from "@/utils/logger";
import { modulesApi, type FocusModeResponse } from "@/lib/api/modules";
import { useAuthStore } from "../store/authStore";
import i18n from "i18next";
import { moduleRegistry } from "../lib/moduleRegistry";
import { queryKeys } from "@/hooks/queries/keys";

interface ModulesContextType {
  enabledModules: string[];
  isLoading: boolean;
  /**
   * The module list could not be read: the shell says so and offers no work.
   * Optional so partial context mocks in tests stay valid; the provider always
   * supplies it.
   */
  modulesError?: boolean;
  isModuleEnabled: (moduleName: string) => boolean;
  refreshModules: () => Promise<void>;
  /** The module the organization is focused on; null when not in focus mode or while loading. */
  focusModule: string | null;
  /**
   * `focusModule: null` means "not focused" only when this is "ready"; until
   * then the shell must neither claim a profile nor offer the screens that
   * focus on one module would lock. Optional for partial context mocks (absent
   * = ready).
   */
  focusStatus?: "loading" | "failed" | "ready";
  /** Read the focus state again after a failed read. */
  refreshFocus?: () => Promise<void>;
  /** Enabled modules hidden from navigation listings by focus mode; empty when not focused. */
  hiddenModules: string[];
}

const ModulesContext = createContext<ModulesContextType | undefined>(undefined);

/**
 * The module list of a default install, used while the real one loads and when
 * signed out. Signed out, the query cache is not used: it may hold another
 * user's modules from an earlier session in the same tab.
 */
export const FALLBACK_MODULES = [
  "core",
  "items",
  "locations",
  "categories",
  "announcements",
  "shopping_lists",
  "stats",
  "stock_takes",
  "nutrition",
  "equipment",
  "partners",
  // Frontend-only built-in modules (always active)
  "inventory",
  "spaces",
  "dashboard",
  "admin",
  "settings",
  "printing",
];

export const ModulesProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { isAuthenticated } = useAuthStore();

  // In the React Query cache so that `invalidation.modules()`, after a profile
  // switch or onboarding, refreshes the nav without a page reload.
  const { data, isPending, isError, refetch } = useQuery<string[]>({
    queryKey: queryKeys.modules.my,
    queryFn: async () => {
      try {
        return await modulesApi.getMyModules();
      } catch (error) {
        logger.error("Failed to fetch enabled modules:", error);
        throw error;
      }
    },
    enabled: isAuthenticated,
    retry: false,
    refetchOnWindowFocus: false,
  });

  // A failed read gives an empty list, not the default install's: that list
  // would offer modules the organization switched off and hide the ones it has
  // on.
  const enabledModules = useMemo(
    () =>
      isAuthenticated
        ? (data ?? (isError ? NO_KNOWN_MODULES : FALLBACK_MODULES))
        : FALLBACK_MODULES,
    [isAuthenticated, data, isError],
  );
  // A disabled (signed-out) query stays pending, and must not block the shell.
  const isLoading = isAuthenticated && isPending;
  const modulesError = isAuthenticated && isError;

  // Null while signed out and while loading: navigation must not narrow on a
  // guess.
  const {
    data: focusData,
    isPending: focusPending,
    isError: focusError,
    refetch: refetchFocus,
  } = useQuery<FocusModeResponse>({
    queryKey: queryKeys.modules.focus,
    queryFn: async () => {
      try {
        return await modulesApi.getFocus();
      } catch (error) {
        logger.error("Failed to fetch focus mode state:", error);
        throw error;
      }
    },
    enabled: isAuthenticated,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const focusModule = focusData?.applied
    ? (focusData.focus_module ?? null)
    : null;

  const focusStatus: "loading" | "failed" | "ready" = !isAuthenticated
    ? "ready"
    : focusError
      ? "failed"
      : focusPending
        ? "loading"
        : "ready";
  const refreshFocus = useCallback(async () => {
    await refetchFocus();
  }, [refetchFocus]);

  // Hidden from navigation listings only; the routes stay reachable by direct
  // link.
  const hiddenModules = useMemo(
    () =>
      focusModule ? enabledModules.filter((name) => name !== focusModule) : [],
    [enabledModules, focusModule],
  );

  // A language switch loads new bundles, so the overrides must be applied
  // again.
  useEffect(() => {
    moduleRegistry.applyI18nOverrides(enabledModules);

    // i18n.on may be absent in test environments where i18next is a stub
    if (typeof i18n?.on !== "function") return;

    const handleLanguageChange = () => {
      moduleRegistry.applyI18nOverrides(enabledModules);
    };
    i18n.on("languageChanged", handleLanguageChange);
    return () => {
      i18n.off("languageChanged", handleLanguageChange);
    };
  }, [enabledModules]);

  // Apply/revert CSS variable theme overrides when enabled modules change.
  useEffect(() => {
    moduleRegistry.applyThemeOverrides(enabledModules);
  }, [enabledModules]);

  const isModuleEnabled = (moduleName: string) => {
    return enabledModules.includes(moduleName) || moduleName === "core";
  };

  const refreshModules = useCallback(async () => {
    await refetch();
  }, [refetch]);

  return (
    <ModulesContext.Provider
      value={{
        enabledModules,
        isLoading,
        modulesError,
        isModuleEnabled,
        refreshModules,
        focusModule,
        focusStatus,
        refreshFocus,
        hiddenModules,
      }}
    >
      {children}
    </ModulesContext.Provider>
  );
};

export const useModules = () => {
  const context = useContext(ModulesContext);
  if (context === undefined) {
    throw new Error("useModules must be used within a ModulesProvider");
  }
  return context;
};

/**
 * The enabled-module list, or an empty list without a provider. For features
 * that only enrich core behaviour, such as module validation rules: a core form
 * must render and save with no modules context.
 */
export const useEnabledModulesOptional = (): string[] => {
  const context = useContext(ModulesContext);
  return context?.enabledModules ?? EMPTY_MODULES;
};

/**
 * The module the organization is focused on, or null without a provider. It
 * reads the shell's own focus query, so asking does not load the settings
 * screen's module calls.
 */
export const useFocusModuleOptional = (): string | null => {
  const context = useContext(ModulesContext);
  return context?.focusModule ?? null;
};

/** Stable identity so consumers' useCallback deps do not change every render. */
const EMPTY_MODULES: string[] = [];

const NO_KNOWN_MODULES: string[] = [];
