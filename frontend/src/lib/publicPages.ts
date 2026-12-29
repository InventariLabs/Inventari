import type { ComponentType } from "react";

/**
 * A page a module serves without an account: the default export of its
 * `modules/<name>/public.ts` is one of these, or an array of them. That file is
 * read before either tree of the application is chosen, so it imports nothing
 * but types, and each page sits behind a dynamic `import()`.
 */
export interface PublicPageDeclaration {
  /** A route pattern under `/public/`, e.g. `/public/example/:token`. */
  path: string;
  /** The tab's title: a catalog key with its namespace, `my_module:key`. */
  titleKey: string;
  /** The page, fetched when its address is opened. */
  page: () => Promise<{ default: ComponentType }>;
}
