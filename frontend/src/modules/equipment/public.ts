import type { PublicPageDeclaration } from "@/module-public-sdk";

/** The attestation link an employee receives by e-mail, opened without an account. */
const attestationPage: PublicPageDeclaration = {
  path: "/public/attestation/:token",
  titleKey: "equipment:attestation.public.pageTitle",
  page: () => import("./pages/AttestationPublicPage"),
};

export default attestationPage;
