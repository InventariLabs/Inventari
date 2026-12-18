import type { ReactNode } from "react";
import { useMediaQuery } from "@/hooks/useMediaQuery";

interface TableOrCardsProps {
  table: ReactNode;
  cards: ReactNode;
  /**
   * The width under which the cards are shown: `md` for a table that fits a
   * tablet, `sm` for a short one, `lg` for one with too many columns for it.
   */
  below?: "sm" | "md" | "lg";
}

const QUERIES = {
  sm: "(max-width: 639px)",
  md: "(max-width: 767px)",
  lg: "(max-width: 1023px)",
} as const;

/**
 * How a list picks between its two readings: a table where a row has columns,
 * cards where a row is a touch target (UI_GUIDELINES §14.1). Only the one shown
 * is in the page, so no row is fetched, rendered or read out twice.
 */
export function TableOrCards({
  table,
  cards,
  below = "md",
}: TableOrCardsProps) {
  return <>{useMediaQuery(QUERIES[below]) ? cards : table}</>;
}
