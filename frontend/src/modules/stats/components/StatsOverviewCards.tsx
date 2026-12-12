import type { AttentionCounts, OverviewStats } from "@/types";
import { TranslateFn } from "@/types/i18n";
import { StatStrip, type StatItem } from "@/module-sdk";

type Props = {
  t: TranslateFn;
  overview: OverviewStats;
  /** The expiry shares, from the one count the health card above reads. */
  attentionCounts: AttentionCounts;
  /** The one expiry decision — see `useTracksExpiry` in shared. */
  tracksExpiry?: boolean;
};

/** The workspace's headline counts, each one the link to what it counts. */
export function StatsOverviewCards({
  t,
  overview,
  attentionCounts,
  tracksExpiry,
}: Props) {
  const items: StatItem[] = [
    {
      key: "records",
      label: t("stats:records"),
      value: overview?.total_items || 0,
      href: "/inventory/items",
    },
    {
      key: "places",
      label: t("stats:places"),
      value: overview?.total_locations || 0,
      href: "/inventory/locations",
    },
    // The same decision the health card above reads, from the same count:
    // these cells read the same count as the health card, not the overview,
    // which would be a second computation of the numbers beside them. These
    // two are conditional on the same decision, so a workspace the card
    // tells "you keep no dates" never sees "0 expiring, 8 expired" one click
    // lower.
    ...(tracksExpiry
      ? [
          {
            key: "expiring",
            label: t("stats:expiringSoon"),
            value: attentionCounts.expiring_soon,
            tone: "warning" as const,
            href: "/inventory/items?filter=expiring",
          },
          {
            key: "expired",
            label: t("stats:expired"),
            value: attentionCounts.expired,
            tone: "danger" as const,
            href: "/inventory/items?filter=expired",
          },
        ]
      : []),
  ];
  return <StatStrip items={items} />;
}
