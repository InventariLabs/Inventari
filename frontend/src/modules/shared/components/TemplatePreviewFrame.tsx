import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ZoomIn, ZoomOut } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/Button";
import { queryKeys } from "@/hooks/queries/keys";
import { apiErrorStatus, extractApiError } from "@/lib/errors";
import {
  templatesApi,
  type TemplateUrlSegment,
} from "@/modules/shared/lib/templates";

interface Props {
  module: TemplateUrlSegment;
  bodyHtml: string;
  className?: string;
}

/** A4 at 96 dpi: the width the print sheet is laid out for. */
const SHEET_WIDTH_PX = 794;

/**
 * The rendered sheet, kept at its paper width and scaled down to the frame.
 *
 * The layout sizes its barcode and QR code in millimetres and pins them beside
 * the issuer block. Given only a phone-wide viewport they cannot shrink — the
 * codes then run over the name and past the right edge. Scaling the whole
 * sheet keeps those positions as the paper has them and shows all of it.
 * On a phone that is too small to read, so a narrow frame also offers the
 * sheet at its own size, to scroll across.
 */
function ScaledSheet({
  srcDoc,
  title,
  className,
}: {
  srcDoc: string;
  title: string;
  className: string;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [zoomed, setZoomed] = useState(false);
  const { t } = useTranslation(["common"]);
  const actualSize = zoomed && scale < 1;
  const shown = actualSize ? 1 : scale;

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const fit = () => {
      const width = frame.clientWidth;
      // jsdom reports no box; keep the sheet at scale 1 there rather than
      // collapsing the frame to nothing.
      if (width > 0) setScale(Math.min(1, width / SHEET_WIDTH_PX));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="space-y-2">
      {scale < 1 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          leftIcon={zoomed ? <ZoomOut size={16} /> : <ZoomIn size={16} />}
          onClick={() => setZoomed(!zoomed)}
        >
          {zoomed
            ? t("common:templates.fit_width")
            : t("common:templates.zoom_in")}
        </Button>
      )}
      <div
        ref={frameRef}
        className={`${actualSize ? "overflow-x-auto overflow-y-hidden" : "overflow-hidden"} ${className}`}
      >
        <iframe
          srcDoc={srcDoc}
          title={title}
          sandbox=""
          style={{
            display: "block",
            width: SHEET_WIDTH_PX,
            height: `${100 / shown}%`,
            margin: "0 auto",
            border: 0,
            transform: `scale(${shown})`,
            transformOrigin: "top left",
          }}
        />
      </div>
    </div>
  );
}

/**
 * What a layout prints, rendered on the example document.
 *
 * Server-side, through the same Jinja pass the PDF goes through: a frame
 * holding the source answers "what does this template say", not "what will
 * the paper look like". A half-written layout is the editor's normal state,
 * so a failed render is an answer rather than an outage to retry — the
 * message says which line Jinja objected to.
 */
export function TemplatePreviewFrame({ module, bodyHtml, className }: Props) {
  const { t, i18n } = useTranslation(["common"]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.templatePreview.render(module, bodyHtml, i18n.language),
    queryFn: () => templatesApi.preview(module, bodyHtml),
    enabled: bodyHtml.trim() !== "",
    retry: false,
  });

  if (error) {
    // A 4xx is the renderer's verdict on the layout (below). Anything else —
    // a 5xx, a network failure — says nothing about the layout, so the frame
    // must not call it broken.
    const status = apiErrorStatus(error);
    if (status === null || status >= 500) {
      return (
        <div role="alert" className="p-4 text-sm text-red-600">
          <p>{t("common:templates.preview_unavailable")}</p>
          <Button
            type="button"
            variant="secondary"
            className="mt-2"
            onClick={() => void refetch()}
          >
            {t("common:actions.retry")}
          </Button>
        </div>
      );
    }
    // The backend's message names the line and file Jinja objected to —
    // without it a broken layout is a dead end. It is Jinja's text, not
    // ours: rendered as text, never as HTML.
    const reason = extractApiError(
      error,
      t("common:templates.preview_failed", "This layout does not render."),
    );
    return (
      <p role="alert" className="text-sm text-red-600 p-4">
        {reason}
      </p>
    );
  }

  return (
    <ScaledSheet
      srcDoc={isLoading ? "" : (data ?? "")}
      className={className ?? "w-full h-[460px] border-0"}
      title={t("common:a11y.templatePreview")}
    />
  );
}
