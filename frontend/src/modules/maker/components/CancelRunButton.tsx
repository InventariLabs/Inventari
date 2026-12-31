import { useId } from "react";
import { useTranslation } from "react-i18next";
import { XCircle } from "lucide-react";

import { Button } from "@/components/ui/Button";

interface Props {
  canManage: boolean;
  canWrite: boolean;
  onCancel: () => void;
  /** "Cancel", or "Stop" for a run under way. */
  label: string;
}

/**
 * "Cancel this run" is the manager's call. The author of a draft who cannot
 * cancel it reads the reason under the row of actions, since a missing button
 * looks like a missing feature and a tooltip does not reach a phone.
 */
export function CancelRunButton({
  canManage,
  canWrite,
  onCancel,
  label,
}: Props) {
  const { t } = useTranslation("maker");
  const reasonId = useId();

  if (!canManage && !canWrite) return null;

  if (!canManage) {
    return (
      <>
        <Button
          variant="ghost"
          size="sm"
          leftIcon={<XCircle size={16} />}
          disabled
          aria-describedby={reasonId}
          data-testid="maker-detail-cancel-button"
        >
          {label}
        </Button>
        <p
          id={reasonId}
          className="order-last basis-full text-xs text-on-secondary"
        >
          {t("detail.cancelNeedsManager")}
        </p>
      </>
    );
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onCancel}
      leftIcon={<XCircle size={16} />}
      data-testid="maker-detail-cancel-button"
    >
      {label}
    </Button>
  );
}
