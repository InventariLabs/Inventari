// A page without an account: nothing here may reach the application.
import {
  apiErrorStatus,
  LoadingSpinner,
  PublicPageFailed,
  setOrganizationCountry,
  UnknownPublicLink,
  usePublicLinkToken,
} from "@/module-public-sdk";

import { DeadLink } from "../components/public/DeadLink";
import { LivePage } from "../components/public/LivePage";
import { usePublicPage, useRefusalText } from "../hooks/usePublicOrder";

/** What a customer's private link opens; `../public.ts` declares it. */
export default function PublicOrderPage() {
  const token = usePublicLinkToken();
  const page = usePublicPage(token);
  const refusal = useRefusalText();

  if (!token) return <UnknownPublicLink />;
  if (page.isPending) return <LoadingSpinner fullScreen />;
  if (!page.data) {
    // Only "not found" is a verdict on the link; anything else may pass.
    if (apiErrorStatus(page.error) === 404) return <UnknownPublicLink />;
    return (
      <PublicPageFailed
        message={refusal(page.error)}
        onRetry={() => void page.refetch()}
      />
    );
  }
  const { status, seller, content } = page.data;
  // Before anything below prints a date.
  setOrganizationCountry(seller.country);
  if (status !== "live" || !content) {
    return <DeadLink token={token} status={status} seller={seller.name} />;
  }
  return (
    <LivePage key={token} token={token} seller={seller} content={content} />
  );
}
