import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { ListControlBarPrimaryTabsProps } from "@/components/ui/ListControlBar";

export type ArchiveTab = "active" | "archived";

/**
 * The tabs making a list and its archive one list in two states, on two routes.
 * The caller switches, so the route is written in the page, where the
 * reachability gate looks.
 */
export function useArchiveTabs(
  showing: ArchiveTab,
  onSwitch: (tab: ArchiveTab) => void,
): ListControlBarPrimaryTabsProps {
  const { t } = useTranslation("common");

  return useMemo(
    () => ({
      value: showing,
      onChange: (value: string) => onSwitch(value as ArchiveTab),
      options: [
        { value: "active", label: t("archiveTabs.active") },
        { value: "archived", label: t("archiveTabs.archived") },
      ],
    }),
    [showing, onSwitch, t],
  );
}
