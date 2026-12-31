import type { TFunction } from "i18next";

/** The last step of making: weighing, measuring or counting what came out. */
export function finishTitle(
  t: TFunction<"maker">,
  kind: "weight" | "volume" | "count",
): string {
  if (kind === "weight") return t("maker:finished.weighOutput");
  if (kind === "volume") return t("maker:finished.measureOutput");
  return t("maker:finished.countOutput");
}
