/*
 * `strictInterpolationChecks` makes `t()` options required for a message with
 * variables, which TypeScript can only tell when the translation resources are
 * typed. Ours are not, so the check reports nothing here, while the signature it
 * produces — a union of argument tuples — is not assignable to a plain
 * `(key, opts?) => string`, the shape helpers and components take `t` as.
 * Remove this if the resources are ever typed.
 */
declare module "i18next" {
  interface CustomTypeOptions {
    strictInterpolationChecks: false;
  }
}

export type TranslateFn = (
  key: string,
  opts?: Record<string, unknown>,
) => string;
