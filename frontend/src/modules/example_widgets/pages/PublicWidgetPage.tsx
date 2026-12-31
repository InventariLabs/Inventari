import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { Card, CardContent } from "@/module-public-sdk";
import { PublicWidgetFrame } from "../components/PublicWidgetFrame";

/**
 * What a link to one widget opens: the reference page without an account. It is
 * declared in `../public.ts`; its endpoint is in `router_public.py`.
 */
export default function PublicWidgetPage() {
  const { t } = useTranslation("example_widgets");
  return (
    <PublicWidgetFrame>
      {(widget, token) => (
        <Card>
          <CardContent className="flex flex-col gap-3 pt-4">
            {widget.picture_url ? (
              <>
                <img
                  src={widget.picture_url}
                  alt={widget.name}
                  className="max-h-64 w-full object-contain"
                />
                <Link
                  to={{
                    pathname: "/public/example-widgets/picture",
                    hash: token,
                  }}
                  className="self-start text-sm text-on-primary underline underline-offset-2"
                >
                  {t("public.showPicture")}
                </Link>
              </>
            ) : null}
            <p className="m-0 text-on">
              {t("fields.quantity")}: {widget.quantity}
            </p>
          </CardContent>
        </Card>
      )}
    </PublicWidgetFrame>
  );
}
