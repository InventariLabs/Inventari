import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import type { PartnerRole } from "@/hooks/partnerRoles";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityLocale } from "@/utils/formatters";
import { PostedActionResult } from "@/modules/warehouse/components/actions/PostedActionResult";
import { ReceiptHomeShelves } from "@/modules/warehouse/components/todo/ReceiptHomeShelves";
import type { PostedReceipt } from "@/modules/warehouse/hooks/useReceiptActions";
import { useReceivingModes } from "@/modules/warehouse/hooks/usePutawayRules";
import { waitingInReceiving } from "./waitingInReceiving";

/** The line under the result: the count, and what the order still expects. */
function successDetails(
  t: TFunction,
  args: {
    pending: boolean;
    quantity: string | null;
    unit: string | null;
    orderNumber: string | null;
    shortCount: number;
  },
): string {
  const parts: string[] = [];
  if (!args.pending && args.quantity && args.unit) {
    parts.push(
      t("receive.success.quantity", {
        quantity: formatQuantityLocale(args.quantity),
        unit: unitLabel(t, args.unit),
      }),
    );
  }
  if (args.orderNumber === null) {
    parts.push(t("receive.success.documentSaved"));
  } else if (args.shortCount > 0) {
    parts.push(
      t("receive.success.orderRemains", {
        number: args.orderNumber,
        count: args.shortCount,
      }),
    );
  } else {
    parts.push(
      t("receive.success.orderComplete", { number: args.orderNumber }),
    );
  }
  return parts.join(" ");
}

/** The result panel, fed by the sheet the reader had just filled in. */
export function ReceiveResult({
  posted,
  partnerRole,
  onAnother,
}: {
  posted: PostedReceipt;
  partnerRole: PartnerRole | null;
  onAnother: () => void;
}) {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const { document, order } = posted;
  const { data: receivingModes } = useReceivingModes();
  return (
    <div className="space-y-4 md:space-y-6">
      <PostedActionResult
        document={document}
        action="receive"
        partnerRole={partnerRole}
        lineCount={document.lines.length}
        waitingIn={waitingInReceiving(document, receivingModes)}
        details={successDetails(t, {
          pending: document.status === "PENDING_APPROVAL",
          quantity: posted.quantity,
          unit: posted.unit,
          orderNumber: order?.number ?? null,
          shortCount: posted.shortCount,
        })}
        extraActions={
          order && (
            <Button
              variant="outline"
              onClick={() => navigate(`/purchase-orders/${order.id}`)}
            >
              {t("receive.backToOrder", { number: order.number })}
            </Button>
          )
        }
        onAnother={onAnother}
      />
      <ReceiptHomeShelves documentId={document.id} />
    </div>
  );
}
