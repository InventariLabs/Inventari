import { useTranslation } from "react-i18next";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";

const STRATEGIES = ["FIFO", "FEFO"] as const;
type RemovalStrategy = (typeof STRATEGIES)[number];

interface RemovalStrategyChoiceProps {
  label: string;
  hint?: string;
  /** The stored value; an empty or missing one reads as FIFO, as the stock
   *  engine reads it. */
  value: string | null | undefined;
  onChange: (strategy: RemovalStrategy) => void;
}

/**
 * Which stock leaves a shelf first — the product's own order, or the one a
 * category gives its new products.
 *
 * The "?" beside the question says what both acronyms mean, so the reader does
 * not have to know them already.
 */
export function RemovalStrategyChoice({
  label,
  hint,
  value,
  onChange,
}: RemovalStrategyChoiceProps) {
  const { t } = useTranslation("items");
  return (
    <ChoiceGroup
      label={label}
      hint={hint}
      help={t("removalStrategy.help")}
      options={STRATEGIES.map((id) => ({ id, label: id }))}
      value={value || "FIFO"}
      onChange={(id) => onChange(id as RemovalStrategy)}
    />
  );
}
