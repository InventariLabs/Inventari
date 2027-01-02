import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api/client";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";

/**
 * Whose labels with bars: products', shelves' (the location's code in Code 128
 * for a 1D scanner) or batches' (the batch's own code, the day it was made and
 * its best-before).
 */
export type BarcodeLabelTarget =
  { itemIds: string[] } | { storageIds: string[] } | { lotIds: string[] };

type TargetKind = "items" | "storages" | "lots";

function targetKind(target: BarcodeLabelTarget): TargetKind {
  if ("itemIds" in target) return "items";
  if ("lotIds" in target) return "lots";
  return "storages";
}

function targetOf(kind: TargetKind, ids: string[]): BarcodeLabelTarget {
  if (kind === "items") return { itemIds: ids };
  if (kind === "lots") return { lotIds: ids };
  return { storageIds: ids };
}

export interface BarcodeLabelOptions {
  width: number;
  height: number;
  copies: number;
  /** A product label's lot and expiry line, when the record has them. */
  details: boolean;
  /** A shelf label's QR beside the bars, for a phone camera. */
  qr: boolean;
  /**
   * A made product's ingredient list and allergens, on a product's or a batch's
   * label.
   */
  composition: boolean;
  /**
   * Let the server take the width from the labels at 18 mm high, for 24 mm
   * tape.
   */
  autoWidth?: boolean;
}

/** The sizes in mm the server prints labels with bars at; it refuses any
 *  other. */
export const LABEL_SIZE_LIMITS = {
  width: { min: 10, max: 300 },
  height: { min: 5, max: 300 },
} as const;

export function labelSideInRange(
  side: keyof typeof LABEL_SIZE_LIMITS,
  value: number,
): boolean {
  const { min, max } = LABEL_SIZE_LIMITS[side];
  return value >= min && value <= max;
}

/**
 * Whether the server takes this size; it works the width out itself when asked
 * to.
 */
export function labelSizeInRange({
  width,
  height,
  autoWidth,
}: Pick<BarcodeLabelOptions, "width" | "height" | "autoWidth">): boolean {
  return (
    labelSideInRange("height", height) &&
    (Boolean(autoWidth) || labelSideInRange("width", width))
  );
}

export interface BarcodeLabelFile {
  blob: Blob;
  /** The width the server drew the labels at, in mm. */
  width: number | null;
  /** Chosen products or locations left out because they carry no code. */
  withoutCode: number;
  /** The first of those products by name; empty for shelves and batches. */
  namesWithoutCode: string[];
  /**
   * Products among the printed ones that have a lot or an expiry date to print,
   * or null when the server does not say (shelf labels).
   */
  withDetails: number | null;
  /**
   * Labels of a made product, which have an ingredient list to print, or null
   * when the server does not say (shelf labels).
   */
  withComposition: number | null;
}

function targetIds(target: BarcodeLabelTarget): string[] {
  if ("itemIds" in target) return target.itemIds;
  if ("lotIds" in target) return target.lotIds;
  return target.storageIds;
}

function postLabels(target: BarcodeLabelTarget, options: BarcodeLabelOptions) {
  const size = {
    // The server checks a width it is told to ignore, so none is sent then.
    ...(options.autoWidth ? { auto_width: true } : { width_mm: options.width }),
    height_mm: options.height,
    copies: options.copies,
  };
  const asBlob = { responseType: "blob" } as const;
  if ("itemIds" in target)
    return api.post<Blob>(
      "/printing/product-labels/png",
      {
        item_ids: target.itemIds,
        details: options.details,
        composition: options.composition,
        ...size,
      },
      asBlob,
    );
  if ("lotIds" in target)
    return api.post<Blob>(
      "/printing/lot-labels/png",
      { lot_ids: target.lotIds, composition: options.composition, ...size },
      asBlob,
    );
  return api.post<Blob>(
    "/printing/location-labels/png",
    { location_ids: target.storageIds, qr: options.qr, ...size },
    asBlob,
  );
}

/** The labels as one PNG — the preview and the download. */
export async function fetchBarcodeLabels(
  target: BarcodeLabelTarget,
  options: BarcodeLabelOptions,
): Promise<BarcodeLabelFile> {
  const response = await postLabels(target, options);
  const withDetails = response.headers["x-labels-with-details"];
  const withComposition = response.headers["x-labels-with-composition"];
  const labelWidth = response.headers["x-label-width"];
  const names: string | undefined =
    response.headers["x-labels-without-code-names"];
  return {
    blob: response.data,
    width: labelWidth === undefined ? null : Number(labelWidth),
    withoutCode: Number(response.headers["x-labels-without-code"] ?? 0),
    namesWithoutCode: names ? (JSON.parse(names) as string[]) : [],
    withDetails: withDetails === undefined ? null : Number(withDetails),
    withComposition:
      withComposition === undefined ? null : Number(withComposition),
  };
}

const NO_CODE = new Set(["PRODUCT_LABEL_NO_CODE", "LOCATION_LABEL_NO_CODE"]);

interface BarcodeLabelPreview {
  /** Object URL of the rendered sheet, or null while there is nothing to show. */
  url: string | null;
  /** The width the server drew the labels at, in mm. */
  width: number | null;
  withoutCode: number;
  namesWithoutCode: string[];
  withDetails: number | null;
  withComposition: number | null;
  isLoading: boolean;
  /** The server's sentence when it refused, e.g. none of them has a code. */
  error: string | null;
  /** The refusal is that none of them has a code, so asking again cannot help. */
  noCode: boolean;
  /** Ask for the preview again after it failed. */
  retry: () => void;
}

/**
 * The preview of the labels, which is the file the download gives.
 *
 * Debounced, because the size fields change on every keystroke and each change
 * is a render on the server. A size the server does not take (the "5" on the
 * way to "50") is not asked for, and the last preview stays.
 */
export function useBarcodeLabelPreview(
  target: BarcodeLabelTarget,
  options: BarcodeLabelOptions,
  failedText: string,
  /** The reader's names for the fields a refusal can name, by API key. */
  fieldNames?: Record<string, string>,
): BarcodeLabelPreview {
  const [state, setState] = useState<
    Omit<BarcodeLabelPreview, "url" | "retry">
  >({
    width: null,
    withoutCode: 0,
    namesWithoutCode: [],
    withDetails: null,
    withComposition: null,
    isLoading: false,
    error: null,
    noCode: false,
  });
  const [url, setUrl] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const currentUrl = useRef<string | null>(null);
  // Only a refusal uses these names, so a new object each render must not
  // re-run the request.
  const fieldNamesRef = useRef(fieldNames);
  useEffect(() => {
    fieldNamesRef.current = fieldNames;
  }, [fieldNames]);
  const kind = targetKind(target);
  const ids = targetIds(target).join(",");
  // A batch prints one label per unit made, up to two hundred of the same. The
  // preview shows one; the download and the printer get them all.
  const { width, height, details, qr, composition, autoWidth } = options;
  const copies = kind === "lots" ? 1 : options.copies;

  useEffect(() => {
    if (ids === "" || !labelSizeInRange({ width, height, autoWidth })) return;
    let cancelled = false;
    setState((s) => ({ ...s, isLoading: true }));

    const timer = setTimeout(() => {
      const chosen = ids.split(",");
      fetchBarcodeLabels(targetOf(kind, chosen), {
        width,
        height,
        copies,
        details,
        qr,
        composition,
        autoWidth,
      })
        .then(({ blob, ...counts }) => {
          if (cancelled) return;
          const previous = currentUrl.current;
          currentUrl.current = URL.createObjectURL(blob);
          setUrl(currentUrl.current);
          if (previous) URL.revokeObjectURL(previous);
          setState({ ...counts, isLoading: false, error: null, noCode: false });
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          // What the labels have to print is still known, so an option whose
          // list does not fit this size stays on screen and can be turned off.
          setState((s) => ({
            width: null,
            withoutCode: 0,
            namesWithoutCode: [],
            withDetails: null,
            withComposition: s.withComposition,
            isLoading: false,
            error: extractApiError(error, failedText, fieldNamesRef.current),
            noCode: NO_CODE.has(extractApiErrorCode(error) ?? ""),
          }));
        });
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    kind,
    ids,
    width,
    height,
    copies,
    details,
    qr,
    composition,
    autoWidth,
    failedText,
    reloadToken,
  ]);

  useEffect(
    () => () => {
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
    },
    [],
  );

  return {
    url,
    ...state,
    retry: () => setReloadToken((token) => token + 1),
  };
}
