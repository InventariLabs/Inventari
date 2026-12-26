import { SCANNER_KEEP_ATTRIBUTE } from "@/module-sdk";
import type { LineItemsEditorFeatures } from "./types";

/** Marks a line's field as one a barcode reader's code does not stay in. */
export const readerProps = (features: LineItemsEditorFeatures) =>
  features.hardwareScan && { [SCANNER_KEEP_ATTRIBUTE]: "" };
