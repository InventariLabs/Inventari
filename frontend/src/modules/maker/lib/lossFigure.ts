import { formatDecimalQty, formatQuantityValue } from "@/utils/formatters";

/**
 * A processing loss as the screens word it. Below zero the output outweighs
 * what went in, so it is said as a gain of that size, never as a negative loss.
 */
export function lossFigure(value: number | string): {
  gain: boolean;
  percent: string;
} {
  const rounded = formatDecimalQty(String(value), 1);
  const gain = Number(rounded) < 0;
  return { gain, percent: formatQuantityValue(Math.abs(Number(rounded))) };
}
