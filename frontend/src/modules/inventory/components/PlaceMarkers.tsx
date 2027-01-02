import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { COMPOSITION_TONE_CLASS } from "@/components/ui/CompositionBar";
import { cn } from "@/lib/utils";
import type { StorageComposition } from "@/modules/inventory/hooks/useDashboardAttention";
import { hasMarkers, MARKERS } from "@/modules/inventory/lib/placeMarkers";

type Segments = StorageComposition["segments"];

/** The markers in words: "1 expiring, 2 low stock". */
function markersLabel(t: TFunction, s: Segments) {
  return [
    s.bad > 0 && t("common:dashboard.composition.expired", { count: s.bad }),
    s.warn > 0 && t("common:dashboard.composition.expiring", { count: s.warn }),
    s.low > 0 && t("common:dashboard.composition.low", { count: s.low }),
  ]
    .filter(Boolean)
    .join(", ");
}

/** What asks for attention in one place: a coloured square and a count per cause. */
export function PlaceMarkers({
  segments,
  className,
}: {
  segments: Segments;
  className?: string;
}) {
  const { t } = useTranslation("common");
  if (!hasMarkers(segments)) return null;
  return (
    <span
      role="img"
      aria-label={markersLabel(t, segments)}
      className={cn(
        "flex shrink-0 items-center text-xs tabular-nums text-on-secondary",
        className,
      )}
    >
      {MARKERS.filter(({ key }) => segments[key] > 0).map(({ key, tone }) => (
        <span
          key={key}
          data-segment={key}
          className="inline-flex items-center gap-1"
        >
          <span
            aria-hidden="true"
            className={cn(
              "h-2 w-2 shrink-0 rounded-sm",
              COMPOSITION_TONE_CLASS[tone],
            )}
          />
          {segments[key]}
        </span>
      ))}
    </span>
  );
}
