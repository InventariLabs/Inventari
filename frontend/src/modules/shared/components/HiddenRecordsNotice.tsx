import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { EyeOff } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useHasPermission } from "@/module-sdk";

interface HiddenRecordsNoticeProps {
  /** Translated one-line copy, the count already filled in. */
  message: string;
  /** Translated label of the control that opens the module-data switch. */
  actionLabel: string;
}

/**
 * One muted line above a list from which the module-data policy hides records,
 * shown also when other rows are visible: that is when a reader cannot notice
 * the gap.
 *
 * Shared by `/inventory/items`, `/inventory/categories` and
 * `/inventory/locations`, each with its own wording.
 *
 * The switch it points at saves only for an administrator, so anyone else reads
 * who can turn it on.
 */
export function HiddenRecordsNotice({
  message,
  actionLabel,
}: HiddenRecordsNoticeProps) {
  const navigate = useNavigate();
  const { t } = useTranslation("common");
  const isAdmin = useHasPermission("admin:access");

  return (
    <p className="flex items-center gap-1.5 text-xs text-on-muted">
      <EyeOff size={14} aria-hidden="true" className="shrink-0" />
      <span>
        {message}{" "}
        {isAdmin ? (
          <Button
            variant="link"
            size="contentSm"
            onClick={() => navigate("/settings#module-data")}
            className="min-h-6 px-0 py-0.5 font-medium underline underline-offset-2 text-on-muted hover:text-on"
          >
            {actionLabel}
          </Button>
        ) : (
          t("access.hiddenRecordsAdminOnly")
        )}
      </span>
    </p>
  );
}
