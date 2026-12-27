import { useTranslation } from "react-i18next";
import { formatQuantityLocale } from "@/utils/formatters";
import { plannedPutaway } from "@/modules/warehouse/landedLocation";
import type {
  DocumentLine,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/**
 * The putaway sentence on a line that still waits for execution, "→ A-12 ·
 * reguła: kategoria Farby", so the worker can correct the plan before it books.
 * After execution `landedElsewhere` takes over. A line whose unit cannot become
 * its product's stock unit shows that instead.
 */
export function PlannedPutawayLine({
  document,
  line,
}: {
  document: WarehouseDocument;
  line: DocumentLine;
}) {
  const { t } = useTranslation("warehouse");
  // Such a line has no plan to show: it says what to correct, in the server's
  // own words.
  if (line.unit_conversion_error) {
    return (
      <p className="text-xs text-red-600 font-medium">
        {line.unit_conversion_error}
      </p>
    );
  }
  const planned = plannedPutaway(document, line);
  if (!planned) return null;

  // An over-full shelf is the headline: the goods still go there, and the
  // numbers say by how much it is over. On a shared shelf that is the sum of
  // all products' shares, as this product's own pair can look roomy on a full
  // shelf.
  if (planned.overCapacity && planned.shelfFill !== null) {
    return (
      <p className="text-xs text-amber-700">
        {t("detail.plannedOverCapacityShared", {
          location: planned.locationName,
          fill: planned.shelfFill,
        })}
      </p>
    );
  }
  if (planned.overCapacity) {
    return (
      <p className="text-xs text-amber-700">
        {t("detail.plannedOverCapacity", {
          location: planned.locationName,
          used: planned.capacityUsed
            ? formatQuantityLocale(planned.capacityUsed)
            : "—",
          max: planned.capacityMax
            ? formatQuantityLocale(planned.capacityMax)
            : "∞",
        })}
      </p>
    );
  }

  // A matched rule that had to step aside is the one thing not to miss about
  // this plan. The sentence still ends with the shelf the line will reach.
  if (planned.warning) {
    return (
      <p className="text-xs text-amber-700">
        {t(`detail.plannedRuleWarning.${planned.warning}`, {
          rule: planned.ruleMatchName ?? t("detail.plannedRuleUnspecified"),
          location: planned.locationName ?? "—",
        })}
      </p>
    );
  }

  const sentence = (() => {
    switch (planned.source) {
      case "rule": {
        // The match key is a word to translate; the match name is data.
        const keyLabel = planned.ruleMatchKey
          ? t(`detail.ruleMatchKeys.${planned.ruleMatchKey}`)
          : "";
        const match = [keyLabel, planned.ruleMatchName]
          .filter(Boolean)
          .join(" ");
        return t("detail.plannedByRule", {
          location: planned.locationName,
          rule: match || t("detail.plannedRuleUnspecified"),
        });
      }
      case "line":
        return t("detail.plannedByLine", {
          location: planned.locationName,
        });
      case "serial":
        return t("detail.plannedBySerial", {
          location: planned.locationName,
        });
      case "record":
        return t("detail.plannedByRecord", {
          location: planned.locationName,
        });
      case "document":
        return t("detail.plannedByDocument", {
          location: planned.locationName,
        });
      case "receiving":
        return t("detail.plannedReceiving", {
          location: planned.locationName,
        });
      default:
        return t("detail.plannedByRule", {
          location: planned.locationName,
          rule: planned.ruleMatchName ?? t("detail.plannedRuleUnspecified"),
        });
    }
  })();

  return <p className="text-xs text-on-secondary">{sentence}</p>;
}
