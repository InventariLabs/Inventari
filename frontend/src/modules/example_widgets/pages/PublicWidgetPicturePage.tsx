import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { PublicWidgetFrame } from "../components/PublicWidgetFrame";

/** A second page of the same link: the widget's picture at full width. */
export default function PublicWidgetPicturePage() {
  const { t } = useTranslation("example_widgets");
  return (
    <PublicWidgetFrame>
      {(widget, token) => (
        <>
          <Link
            to={{ pathname: "/public/example-widgets", hash: token }}
            className="self-start text-sm text-on-primary underline underline-offset-2"
          >
            {t("public.backToWidget")}
          </Link>
          {widget.picture_url ? (
            <img
              src={widget.picture_url}
              alt={widget.name}
              className="h-auto w-full"
            />
          ) : null}
        </>
      )}
    </PublicWidgetFrame>
  );
}
