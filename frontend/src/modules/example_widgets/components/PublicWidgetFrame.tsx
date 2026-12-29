import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

// A page without an account imports from the public SDK: `@/module-sdk` carries the
// whole application with it.
import {
  apiErrorStatus,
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
 * What every page of a widget's link does: reads the widget, says why where it
 * cannot, and puts the page's own content in the owner's frame.
 */
export function PublicWidgetFrame({
  children,
}: {
  children: (widget: PublicWidget, token: string) => ReactNode;
}) {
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
  const { name, owner } = widget.data;
  return (
    <PublicPageFrame
      owner={owner}
      title={name}
      footer={
        <p className="m-0">{t("public.sharedBy", { owner: owner.name })}</p>
      }
    >
      {children(widget.data, token)}
    </PublicPageFrame>
  );
}
