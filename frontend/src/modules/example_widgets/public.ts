import type { PublicPageDeclaration } from "@/module-public-sdk";

/** One widget shown to whoever holds its link, without an account. */
const sharedWidgetPage: PublicPageDeclaration = {
  path: "/public/example-widgets/:token",
  titleKey: "example_widgets:public.pageTitle",
  page: () => import("./pages/PublicWidgetPage"),
};

export default sharedWidgetPage;
