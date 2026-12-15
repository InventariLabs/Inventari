/**
 * Which addresses are served without an account.
 *
 * `Root.tsx` reads this before importing either tree, so the answer has to be
 * a pure function of the path — no router provider, no store, no module
 * registry. A module declares its page in `modules/<name>/public.ts`, and
 * only the patterns declared there are public: a path that starts with
 * `/public/` but matches none is a mistyped address, and it belongs to the
 * application's own 404.
 */
import { matchPath } from "react-router-dom";

import type { PublicPageDeclaration } from "@/lib/publicPages";

export interface PublicPage extends PublicPageDeclaration {
  /** The declaring module, whose translations the page is drawn with. */
  module: string;
}

/**
 * The declarations of *files* (path → declaration) that may be served: a
 * pattern outside `/public/` would take an address away from the signed-in
 * application, so it is passed over.
 */
export function publicPagesFrom(
  files: Record<string, PublicPageDeclaration>,
): PublicPage[] {
  return Object.entries(files)
    .filter(([, declaration]) => declaration.path.startsWith("/public/"))
    .map(([file, declaration]) => ({
      ...declaration,
      module: file.split("/")[2],
    }));
}

export const PUBLIC_PAGES = publicPagesFrom(
  import.meta.glob<PublicPageDeclaration>("./modules/*/public.ts", {
    eager: true,
    import: "default",
  }),
);

export function publicPageAt(pathname: string): PublicPage | undefined {
  return PUBLIC_PAGES.find((page) => matchPath(page.path, pathname) !== null);
}
