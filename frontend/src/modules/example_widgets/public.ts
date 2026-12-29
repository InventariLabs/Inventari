import type { PublicPageDeclaration } from "@/module-public-sdk";

/**
 * One widget shown to whoever holds its link, without an account, and its picture
 * on a page of its own. The link's token follows the `#`, which a browser does not
 * send.
 */
const sharedWidgetPages: PublicPageDeclaration[] = [
  {
    path: "/public/example-widgets",
    titleKey: "example_widgets:public.pageTitle",
    page: () => import("./pages/PublicWidgetPage"),
  },
  {
    path: "/public/example-widgets/picture",
    titleKey: "example_widgets:public.pictureTitle",
    page: () => import("./pages/PublicWidgetPicturePage"),
  },
];

export default sharedWidgetPages;
