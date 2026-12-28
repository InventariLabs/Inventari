import type { ReactNode } from "react";
import { useMediaQuery } from "@/hooks/useMediaQuery";

interface TableOrCardsProps {
  table: ReactNode;
  cards: ReactNode;
  /**
   * Cards below this width: `md` for a table that fits a tablet, `sm` for a short
   * one, `lg` for a wide one, `xl` for a wide one beside a side list.
   */
  below?: "sm" | "md" | "lg" | "xl";
}

const QUERIES = {
  sm: "(max-width: 639px)",
  md: "(max-width: 767px)",
  lg: "(max-width: 1023px)",
  xl: "(max-width: 1279px)",
} as const;

/**
 * A table where rows have columns, cards where rows are touch targets
 * (UI_GUIDELINES §14.1). Only the shown one is mounted.
 */
export function TableOrCards({
  table,
  cards,
  below = "md",
}: TableOrCardsProps) {
  return <>{useMediaQuery(QUERIES[below]) ? cards : table}</>;
}
