/** What the catalogue lookup returns for a tag no module owns. */
const NOT_A_MODULE = "\u0000";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * Says which module owns a location. A module's location reaches a general
 * picker when the organization asked for one mixed list, or when a record
 * already stands there; its bare name would read as one of the organization's
 * own.
 *
 * A tag with no name in the catalogue (`modules.<tag>.name`) is not a module:
 * the backend also tags a food-behaviour location "food", which is a kind of
 * place, not an owner. Such a location gets no badge.
 *
 * `t` is structural rather than i18next's TFunction, because some panels pass a
 * narrower one.
 */
export function storageModuleBadge(
  t: Translate,
  contextTag: string | null | undefined,
): string | undefined {
  const module = storageModuleName(t, contextTag);
  return module && t("picker.moduleBadge", { ns: "locations", module });
}

/** The display name of the module a location's tag names, if it names one. */
export function storageModuleName(
  t: Translate,
  contextTag: string | null | undefined,
): string | undefined {
  if (!contextTag) return undefined;
  const module = t(`modules.${contextTag}.name`, {
    ns: "modules",
    defaultValue: NOT_A_MODULE,
  });
  return module === NOT_A_MODULE ? undefined : module;
}
