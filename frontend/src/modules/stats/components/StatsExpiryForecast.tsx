import { Calendar } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatStrip, type StatTone } from "@/module-sdk";
import type { ExpiryForecast } from "@/types";
import { TranslateFn } from "@/types/i18n";

const PERIOD_TRANSLATIONS_KEYS: Record<string, string> = {
  Expired: "dashboard.expired",
  Today: "dashboard.today",
  Tomorrow: "dashboard.tomorrow",
  "This week": "dashboard.thisWeek",
  "Next 2 weeks": "dashboard.next2Weeks",
  "This month": "dashboard.thisMonth",
};

const PERIOD_TONES: Record<string, StatTone> = {
  Expired: "danger",
  Today: "warning",
  Tomorrow: "warning",
};

type Props = {
  t: TranslateFn;
  expiryForecast: ExpiryForecast[];
};

export function StatsExpiryForecast({ t, expiryForecast }: Props) {
  return (
    <Card className="p-4 sm:p-8 border border-transparent">
      <h2 className="text-sm font-semibold text-on-muted uppercase tracking-wide mb-4 sm:mb-8 ml-1 flex items-center gap-2">
        <Calendar size={16} />
        {t("stats:expiryForecast")}
      </h2>
      {expiryForecast && expiryForecast.length > 0 ? (
        <StatStrip
          items={expiryForecast.map(({ period, count }) => ({
            key: period,
            label: PERIOD_TRANSLATIONS_KEYS[period]
              ? t(PERIOD_TRANSLATIONS_KEYS[period], { ns: "common" })
              : period,
            value: count,
            tone: PERIOD_TONES[period],
          }))}
        />
      ) : (
        <p className="text-on-muted text-center py-12 font-medium italic">
          {t("stats:noExpiryData")}
        </p>
      )}
    </Card>
  );
}
