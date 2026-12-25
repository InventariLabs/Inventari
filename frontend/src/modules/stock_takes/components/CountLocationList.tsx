import { useTranslation } from "react-i18next";
import { Check, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PhoneList, PhoneListRow } from "@/module-sdk";
import type { TranslateFn } from "@/types/i18n";

/** One place the reader may count, with what is known about its counting. */
export interface CountablePlace {
  id: string;
  name: string;
  /** The name with every place it stands in before it. */
  path: string;
  lastCountedAt: string | null;
  /** The count open on this place now, when one is. */
  stockTakeId: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Last counted 12 days ago", "Counted today", or "Never counted". */
function lastCountedText(
  t: TranslateFn,
  lastCountedAt: string | null,
  now: Date = new Date(),
): string {
  if (!lastCountedAt) return t("stock_takes:count.neverCounted");
  const days = Math.floor(
    (now.getTime() - new Date(lastCountedAt).getTime()) / DAY_MS,
  );
  if (days <= 0) return t("stock_takes:count.countedToday");
  return t("stock_takes:count.lastCounted", { count: days });
}

/** The places a place stands in, without its own name at the end. */
function placeAround({ name, path }: CountablePlace): string {
  return path.endsWith(name)
    ? path.slice(0, -name.length).replace(/\W+$/u, "")
    : path;
}

/**
 * The places to count, the longest without a count first. A place under an
 * open count says so and opens that count instead of being chosen again: one
 * count per place at a time.
 */
export function CountLocationList({
  places,
  selectedId,
  onSelect,
  onResume,
  canSelect = true,
  asRows = false,
}: {
  places: CountablePlace[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onResume: (stockTakeId: string) => void;
  /** An account that may not start a count still reads the list and opens a count under way. */
  canSelect?: boolean;
  /** A phone's rows: the place's own name, and where it stands under it. */
  asRows?: boolean;
}) {
  const { t } = useTranslation("stock_takes");
  const pick = (place: CountablePlace) =>
    place.stockTakeId ? onResume(place.stockTakeId) : onSelect(place.id);

  if (asRows) {
    return (
      <PhoneList>
        {places.map((place) => (
          <PhoneListRow
            key={place.id}
            title={
              <>
                {place.name}
                {place.id === selectedId && !place.stockTakeId && (
                  <span className="sr-only">, {t("count.chosen")}</span>
                )}
              </>
            }
            onOpen={() => pick(place)}
            className={
              place.id === selectedId ? "[&>div]:bg-surface-raised" : ""
            }
            action={
              place.id === selectedId && !place.stockTakeId ? (
                <Check size={18} className="text-on-success" aria-hidden />
              ) : undefined
            }
            badges={
              place.stockTakeId ? (
                <Badge variant="outline">{t("count.underWay")}</Badge>
              ) : undefined
            }
          >
            <p className="break-words text-xs text-on-secondary">
              {[placeAround(place), lastCountedText(t, place.lastCountedAt)]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </PhoneListRow>
        ))}
      </PhoneList>
    );
  }

  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-surface-card">
      {places.map((place) => {
        const selected = place.id === selectedId;
        return (
          <li key={place.id}>
            <Button
              variant="ghost"
              size="content"
              aria-pressed={place.stockTakeId ? undefined : selected}
              disabled={!place.stockTakeId && !canSelect}
              onClick={() => pick(place)}
              className={`w-full justify-start gap-3 rounded-none px-4 py-3 text-left ${selected ? "bg-surface-raised" : ""}`}
            >
              <MapPin size={18} className="shrink-0 text-on-muted" />
              <span className="flex min-w-0 flex-1 flex-col items-start">
                <span className="font-medium text-on break-words">
                  {place.path}
                </span>
                <span className="text-sm text-on-secondary">
                  {lastCountedText(t, place.lastCountedAt)}
                </span>
              </span>
              {place.stockTakeId ? (
                <Badge variant="outline">{t("count.underWay")}</Badge>
              ) : (
                selected && (
                  <Check size={18} className="shrink-0 text-on-success" />
                )
              )}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
