import type { ComponentType } from "react";

/**
 * A page a module serves without an account, as `modules/<name>/public.ts`
 * declares it (its default export).
 *
 * The file is read before either tree of the application is chosen, so it
 * holds the declaration alone: nothing imported but types, the page behind a
 * dynamic `import()`.
 */
export interface PublicPageDeclaration {
  /** A route pattern under `/public/`, e.g. `/public/example/:token`. */
  path: string;
  /** The tab's title: a catalog key with its namespace, `my_module:key`. */
  titleKey: string;
  /** The page, fetched when its address is opened. */
  page: () => Promise<{ default: ComponentType }>;
}
