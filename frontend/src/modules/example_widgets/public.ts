import type { PublicPageDeclaration } from "@/module-public-sdk";

/**
 * One widget shown to whoever holds its link, without an account. The link's token
 * follows the `#`, which a browser does not send.
 */
const sharedWidgetPage: PublicPageDeclaration = {
  path: "/public/example-widgets",
  titleKey: "example_widgets:public.pageTitle",
  page: () => import("./pages/PublicWidgetPage"),
};

export default sharedWidgetPage;
