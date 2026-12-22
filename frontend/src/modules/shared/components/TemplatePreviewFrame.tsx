import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ZoomIn, ZoomOut } from "lucide-react";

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
 * Scaled to a phone, though, its print is too small to read, so a frame
 * narrower than the paper offers the full size, scrolled sideways.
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
  const { t } = useTranslation("common");
  const [fit, setFit] = useState(1);
  const [fullSize, setFullSize] = useState(false);
  const scale = fullSize ? 1 : fit;

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const fit = () => {
      const width = frame.clientWidth;
      // jsdom reports no box; keep the sheet at scale 1 there rather than
      // collapsing the frame to nothing.
      if (width > 0) setFit(Math.min(1, width / SHEET_WIDTH_PX));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="space-y-2">
      {fit < 1 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          leftIcon={fullSize ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
          onClick={() => setFullSize((now) => !now)}
        >
          {t(
            fullSize
              ? "templates.preview_fit_width"
              : "templates.preview_full_size",
          )}
        </Button>
      )}
      <div
        ref={frameRef}
        className={`${fullSize ? "overflow-auto" : "overflow-hidden"} ${className}`}
      >
        <iframe
          srcDoc={srcDoc}
          title={title}
          sandbox=""
          style={{
            display: "block",
            width: SHEET_WIDTH_PX,
            height: `${100 / scale}%`,
            margin: "0 auto",
            border: 0,
            transform: `scale(${scale})`,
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
