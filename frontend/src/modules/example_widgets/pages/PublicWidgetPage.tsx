import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

// A page without an account imports from the public SDK: `@/module-sdk` carries the
// whole application with it.
import {
  apiErrorStatus,
  Card,
  CardContent,
  LoadingSpinner,
  PUBLIC_LINK_HEADER,
  publicApi,
  PublicPageFailed,
  PublicPageFrame,
  UnknownPublicLink,
  usePublicLinkToken,
  type components,
  queryKeys,
} from "@/module-public-sdk";

type PublicWidget = components["schemas"]["PublicWidgetSchema"];

/**
 * What a link to one widget opens: the reference page without an account. It is
 * declared in `../public.ts`; its endpoint is in `router_public.py`.
 */
export default function PublicWidgetPage() {
  const { t } = useTranslation("example_widgets");
  const token = usePublicLinkToken();
  const widget = useQuery({
    queryKey: queryKeys.publicPage.read("example_widgets", token),
    queryFn: async () => {
      const response = await publicApi.get<PublicWidget>(
        "/public/example-widgets/widget",
        { headers: { [PUBLIC_LINK_HEADER]: token } },
      );
      return response.data;
    },
    enabled: Boolean(token),
    retry: false,
  });

  // Only "not found" is a verdict on the link; anything else may pass.
  if (!token || apiErrorStatus(widget.error) === 404) {
    return <UnknownPublicLink />;
  }
  if (widget.isPending) return <LoadingSpinner fullScreen />;
  if (!widget.data) {
    return (
      <PublicPageFailed
        message={t("public.loadFailed")}
        onRetry={() => void widget.refetch()}
      />
    );
  }
  const { name, quantity, owner } = widget.data;
  return (
    <PublicPageFrame
      owner={owner}
      title={name}
      footer={
        <p className="m-0">{t("public.sharedBy", { owner: owner.name })}</p>
      }
    >
      <Card>
        <CardContent className="pt-4">
          <p className="m-0 text-on">
            {t("fields.quantity")}: {quantity}
          </p>
        </CardContent>
      </Card>
    </PublicPageFrame>
  );
}
