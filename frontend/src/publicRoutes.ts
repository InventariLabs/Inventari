/**
 * Which addresses are served without an account.
 *
 * `Root.tsx` reads this before importing either tree, so the answer has to be a
 * pure function of the path: no router provider, no store, no module registry.
 * A module declares its pages in `modules/<name>/public.ts`, and only those
 * patterns are public: a `/public/` path that matches none gets the
 * application's own 404.
 */
import { matchPath } from "react-router-dom";

import type { PublicPageDeclaration } from "@/lib/publicPages";

export interface PublicPage extends PublicPageDeclaration {
  /** The declaring module, whose translations the page is drawn with. */
  module: string;
}

type Declared = PublicPageDeclaration | PublicPageDeclaration[];

/**
 * The declarations of *files* (path → one or several) that may be served. A
 * pattern outside `/public/` is skipped: it would take an address away from the
 * signed-in application.
 */
export function publicPagesFrom(files: Record<string, Declared>): PublicPage[] {
  return Object.entries(files).flatMap(([file, declared]) =>
    [declared]
      .flat()
      .filter((declaration) => declaration.path.startsWith("/public/"))
      .map((declaration) => ({
        ...declaration,
        module: file.split("/")[2],
      })),
  );
}

export const PUBLIC_PAGES = publicPagesFrom(
  import.meta.glob<Declared>("./modules/*/public.ts", {
    eager: true,
    import: "default",
  }),
);

export function publicPageAt(pathname: string): PublicPage | undefined {
  return PUBLIC_PAGES.find((page) => matchPath(page.path, pathname) !== null);
}
