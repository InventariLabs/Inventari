import { useTranslation } from "react-i18next";
import { Home } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useAlwaysAtHome } from "../hooks/useAlwaysAtHome";
import { ExclusionGate } from "./ExclusionGate";

export function ExclusionToggle({
  name,
  templateId,
}: {
  name: string;
  templateId?: string | null;
}) {
  const { t } = useTranslation(["recipes", "common"]);
  // The exclusion is written through `recipes:write`, so a reader gets no
  // toggle: it would end in a 403.
  const canWrite = useCanWrite("recipes");
  const { isExcluded, toggle, gate } = useAlwaysAtHome(name, templateId);

  if (!canWrite) return null;

  return (
    <ExclusionGate {...gate}>
      <Button
        size="content"
        type="button"
        variant="ghost"
        onClick={toggle}
        className={`px-1.5 py-0.5 rounded-md text-xs font-medium gap-1 shrink-0 ${
          isExcluded
            ? "text-on font-medium bg-primary-50 border-primary-500 hover:bg-primary-50"
            : "text-on-muted hover:text-primary-600 hover:bg-surface-raised"
        }`}
        title={t("meal_planner.exclusions_toggle_tooltip")}
      >
        <Home size={16} fill={isExcluded ? "currentColor" : "none"} />
        {t("meal_planner.exclusions_toggle_label")}
      </Button>
    </ExclusionGate>
  );
}
