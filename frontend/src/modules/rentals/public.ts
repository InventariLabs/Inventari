import type { PublicPageDeclaration } from "@/module-public-sdk";

/**
 * The rental agreement, read and confirmed by whoever holds its link, without an
 * account. The link's token follows the `#`, which a browser does not send.
 */
const agreementPage: PublicPageDeclaration = {
  path: "/public/rentals",
  titleKey: "rentals:public.pageTitle",
  page: () => import("./pages/AgreementPublicPage"),
};

export default agreementPage;
