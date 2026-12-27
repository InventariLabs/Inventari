import { useQueries } from "@tanstack/react-query";

import { modulesApi, type ModuleSettingsField } from "@/lib/api/modules";
import { queryKeys } from "@/hooks/queries/keys";

/** A settings path as the journal prints it → the key its catalogue names it by. */
export type SettingTitleKeys = Record<string, string>;

function collect(
  fields: Record<string, ModuleSettingsField> | undefined,
  prefix: string,
  out: SettingTitleKeys,
): void {
  for (const [name, field] of Object.entries(fields ?? {})) {
    const path = prefix ? `${prefix}.${name}` : name;
    if (field.title_key) out[path] = field.title_key;
    collect(field.properties, path, out);
  }
}

/**
 * The `title_key` of each settings field by module, so the audit log names a
 * setting as the settings screen does.
 *
 * Only the modules the visible rows mention are fetched, under the settings
 * screen's own query key, so the two share the answer.
 */
export function useModuleSettingTitles(
  moduleNames: (string | null)[],
): Record<string, SettingTitleKeys> {
  const names = [
    ...new Set(moduleNames.filter((name): name is string => Boolean(name))),
  ].sort();

  const results = useQueries({
    queries: names.map((name) => ({
      queryKey: queryKeys.modules.settings(name),
      queryFn: () => modulesApi.getSettings(name),
      // A module's schema changes only with a deployment.
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });

  const titles: Record<string, SettingTitleKeys> = {};
  names.forEach((name, index) => {
    const schema = results[index]?.data?.settings_schema;
    if (!schema) return;
    const out: SettingTitleKeys = {};
    collect(schema.properties, "", out);
    titles[name] = out;
  });
  return titles;
}
