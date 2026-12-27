/**
 * Runs modules' validation rules (`ModuleRegistry.getValidationRules`) on a core
 * form, on submit, with the core rules.
 * - Core errors win: a rule only fills a field with no error.
 * - A throwing rule is logged and skipped, so module code cannot wedge the form.
 */
import { useCallback } from "react";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import { moduleRegistry } from "@/lib/moduleRegistry";
import type { CoreFormName } from "@/lib/moduleRegistry/moduleInterfaces";

/** Error key used for cross-field ('*') rule messages. */
export const FORM_LEVEL_ERROR_KEY = "__form__";

export function useModuleValidation(form: CoreFormName) {
  // Optional on purpose: a core form must still render and save where no
  // ModulesProvider is mounted. Module validation is an enrichment.
  const enabledModules = useEnabledModulesOptional();

  return useCallback(
    (formData: Record<string, unknown>): Record<string, string> => {
      const rules = moduleRegistry.getValidationRules(form, enabledModules);
      const errors: Record<string, string> = {};

      for (const rule of rules) {
        const key = rule.field === "*" ? FORM_LEVEL_ERROR_KEY : rule.field;
        if (errors[key]) continue; // first rule by priority wins

        let message: string | null;
        try {
          const value = rule.field === "*" ? undefined : formData[rule.field];
          message = rule.validator(value, formData);
        } catch (error) {
          console.error(
            `[moduleValidation] rule for ${form}.${rule.field} threw; skipping`,
            error,
          );
          continue;
        }

        if (message) errors[key] = message;
      }

      return errors;
    },
    [form, enabledModules],
  );
}
