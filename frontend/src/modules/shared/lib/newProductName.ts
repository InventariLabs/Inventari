import { GS1_SEPARATOR } from "@/module-sdk";

interface FoundProduct {
  name: string;
  sku?: string | null;
  barcode?: string | null;
}

/** Eight digits or more, hyphens and spaces aside, or an ISBN-10 ending in X. */
const CODE_SHAPE = /^(\d{8,}|\d{9}x)$/i;

/**
 * Whether typed text that found `results` may still name a product of its own
 * ("Salt" beside "Curing salt"): no result carries it, and it is not a code.
 */
export function isNewProductName(
  typed: string,
  results: FoundProduct[],
): boolean {
  const wanted = typed.trim().toLowerCase();
  if (!wanted || wanted.includes(GS1_SEPARATOR)) return false;
  if (CODE_SHAPE.test(wanted.replace(/[\s-]+/g, ""))) return false;
  return !results.some((product) =>
    [product.name, product.sku, product.barcode].some(
      (value) => value?.trim().toLowerCase() === wanted,
    ),
  );
}
