import type { PublicPageDeclaration } from "@/module-public-sdk";

/**
 * A customer's own order page. The link's token rides in the address fragment,
 * which a browser never sends, so no access log holds it.
 */
const orderPage: PublicPageDeclaration = {
  path: "/public/order",
  titleKey: "order_link:public.pageTitle",
  page: () => import("./pages/PublicOrderPage"),
};

export default orderPage;
