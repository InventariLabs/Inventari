import { Check, Leaf } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isFromOpenFoodFacts } from "../productNutrition";

/** Where the figures came from, when that is someone else's database or a photo. */
export function NutritionSource({
  metadata,
}: {
  metadata: Record<string, unknown>;
}) {
  const { t } = useTranslation(["nutrition", "common"]);

  if (isFromOpenFoodFacts(metadata)) {
    return (
      <div className="flex items-center gap-1.5 text-[10px]">
        <Leaf size={11} className="text-accent-600" />
        {/* The database's own name is cited, not translated. */}
        <span className="text-accent-700 font-medium">Open Food Facts</span>
        <span className="text-on-muted">·</span>
        <a
          href="https://world.openfoodfacts.org"
          target="_blank"
          rel="noopener noreferrer"
          className="text-accent-600 font-semibold hover:underline"
        >
          {t("source.learnMore")}
        </a>
        <span className="text-on-muted">·</span>
        <span className="text-on-muted">{t("source.communityNote")}</span>
      </div>
    );
  }
  if (metadata.nutrition_source !== "vision_capture") return null;
  return (
    <div className="flex items-center gap-1.5 text-[10px]">
      <Check size={11} className="text-accent-600" />
      <span className="text-accent-700 font-medium">
        {t("source.visionCapture")}
      </span>
    </div>
  );
}
