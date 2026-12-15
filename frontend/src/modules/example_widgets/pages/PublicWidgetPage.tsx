import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";

// A page without an account imports from the public SDK, never from
// `@/module-sdk`: that one carries the application with it.
import {
  apiErrorStatus,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  LoadingSpinner,
  publicApi,
  type components,
  queryKeys,
} from "@/module-public-sdk";

type PublicWidget = components["schemas"]["PublicWidgetSchema"];

/**
 * What a link to one widget opens: the reference page without an account. Its
 * declaration is `../public.ts`, its endpoint `router_public.py`.
 */
export default function PublicWidgetPage() {
  const { t } = useTranslation("example_widgets");
  const { token } = useParams<{ token: string }>();
  const widget = useQuery({
    queryKey: queryKeys.publicPage.read("example_widgets", token),
    queryFn: async () => {
      const response = await publicApi.get<PublicWidget>(
        `/public/example-widgets/${token}`,
      );
      return response.data;
    },
    retry: false,
  });

  if (widget.isPending) return <LoadingSpinner fullScreen />;

  // Only "not found" is a verdict on the link; anything else may pass.
  const dead = apiErrorStatus(widget.error) === 404;

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-4">
      <Card className="w-full max-w-md text-center">
        {widget.data ? (
          <>
            <CardHeader>
              <CardTitle as="h1" className="break-words">
                {widget.data.name}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-on-secondary">
                {t("fields.quantity")}: {widget.data.quantity}
              </p>
            </CardContent>
          </>
        ) : (
          <>
            <CardHeader>
              <CardTitle as="h1">
                {dead ? t("public.notFound") : t("public.loadFailed")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {dead ? (
                <p className="text-on-secondary">{t("public.notFoundHint")}</p>
              ) : (
                <Button onClick={() => void widget.refetch()}>
                  {t("common:actions.retry")}
                </Button>
              )}
            </CardContent>
          </>
        )}
      </Card>
    </div>
  );
}
