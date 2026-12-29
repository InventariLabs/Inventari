import type { PublicPageDeclaration } from "@/module-public-sdk";

/**
 * The pages whoever holds a link opens without an account: one rental agreement,
 * what an organization lends out, and one request sent from that list. A link's
 * token follows the `#`, which a browser does not send.
 */
const publicPages: PublicPageDeclaration[] = [
  {
    path: "/public/rentals",
    titleKey: "rentals:public.pageTitle",
    page: () => import("./pages/AgreementPublicPage"),
  },
  {
    path: "/public/rentals/catalogue",
    titleKey: "rentals:catalogue.pageTitle",
    page: () => import("./pages/CataloguePublicPage"),
  },
  {
    path: "/public/rentals/request",
    titleKey: "rentals:request.pageTitle",
    page: () => import("./pages/RequestPublicPage"),
  },
];

export default publicPages;
