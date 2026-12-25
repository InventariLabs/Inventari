/**
 * The modules that declare `standalone`, by name.
 *
 * The live registry only holds modules the organization has enabled, so it
 * cannot say which switched-off ones *could* stand alone. The offer to show
 * just one module needs that when none is enabled, to tell the reader what to
 * switch on. `standaloneGate.test.ts` compares this list with the declarations.
 */
export const STANDALONE_MODULE_NAMES: readonly string[] = [
  "equipment",
  "maker",
  "recipes",
  "shopping_lists",
  "warehouse",
];
