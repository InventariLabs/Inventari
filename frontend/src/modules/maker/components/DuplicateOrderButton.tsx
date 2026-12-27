import { useTranslation } from "react-i18next";
import { Copy } from "lucide-react";

import { Button } from "@/components/ui/Button";

interface Props {
  orderId: string;
  isDuplicating: boolean;
  onDuplicate: (orderId: string, event: React.MouseEvent) => void;
  /** `maker-card-…` on a card, `maker-row-…` in the table. */
  testId: string;
}

/**
 * "Duplicate this order", shared by the card and the row so both are gated the
 * same.
 */
export function DuplicateOrderButton({
  orderId,
  isDuplicating,
  onDuplicate,
  testId,
}: Props) {
  const { t } = useTranslation("maker");

  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={(e) => onDuplicate(orderId, e)}
      disabled={isDuplicating}
      leftIcon={<Copy size={14} />}
      data-testid={testId}
    >
      {t("productionList.duplicate")}
    </Button>
  );
}
