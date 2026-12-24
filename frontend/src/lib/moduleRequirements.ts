import type { ModuleInfo } from "@/types";

/**
 * Everything that has to be switched on before *names*, deepest first. It
 * looks past modules that are on, as the server does: one of them may still
 * miss something of its own.
 */
export function missingRequirements(
  names: string[] | undefined,
  modulesByName: ReadonlyMap<string, ModuleInfo>,
  isOn: (name: string) => boolean,
  seen = new Set<string>(),
): ModuleInfo[] {
  return (names ?? []).flatMap((name) => {
    const module = modulesByName.get(name);
    if (!module || seen.has(name)) return [];
    seen.add(name);
    return [
      ...missingRequirements(module.requires, modulesByName, isOn, seen),
      ...(isOn(name) || module.is_always_on ? [] : [module]),
    ];
  });
}
