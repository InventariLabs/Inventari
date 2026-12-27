import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";

/**
 * Names the purpose a label was generated for. The pool stores a bare `context_tag`,
 * named by the module that claims it; an unclaimed one (module uninstalled) shows raw,
 * since its printed labels are still on shelves.
 */
export function useLabelPurposeName(): (contextTag?: string | null) => string {
  const { t } = useTranslation(["labels"]);
  const enabledModules = useEnabledModulesOptional();

  const byTag = useMemo(() => {
    const map = new Map<string, string>();
    moduleRegistry
      .getLabelPurposes(enabledModules)
      .forEach((purpose) => map.set(purpose.contextTag, purpose.labelKey));
    return map;
  }, [enabledModules]);

  return useCallback(
    (contextTag?: string | null) => {
      if (!contextTag) return t("labels:generateModal.purposeProduct");
      const labelKey = byTag.get(contextTag);
      return labelKey ? t(labelKey, contextTag) : contextTag;
    },
    [byTag, t],
  );
}
