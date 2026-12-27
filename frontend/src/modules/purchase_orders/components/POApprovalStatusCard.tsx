import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ListChecks } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { TypedSlot } from "@/components/Slot";
import { usePORequestApprovalMessage } from "../hooks/usePOConfirmOffer";
import type { PurchaseOrder } from "../types/purchase-orders";

interface POApprovalStatusCardProps {
  po: PurchaseOrder;
  /** Approve adapter; receives the note typed in the confirm dialog. */
  onApprove: (requestId: string, notes?: string) => Promise<void>;
  onRequest: () => Promise<void>;
  onReject: (requestId: string, notes: string) => Promise<void>;
}

export function POApprovalStatusCard({
  po,
  onApprove,
  onRequest,
  onReject,
}: POApprovalStatusCardProps) {
  const { t } = useTranslation(["purchase_orders", "common"]);
  // On a parked order with a withdrawn request this is the only Request
  // approval, so it says what the draft's dialog does, dead end included.
  const requestConsequence = usePORequestApprovalMessage(po);

  return (
    <Card className="p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* The slot takes the card's width, or its right-aligned Approve
        and Reject end mid-card. */}
        <TypedSlot
          className="min-w-0 flex-1 basis-full sm:basis-0"
          name="approval_status_badge"
          data={{
            targetType: "purchase_order",
            targetId: po.id,
            // The request goes through this module's proxy endpoint, gated on
            // purchase_orders:write, so the button checks that module's right.
            requestModule: "purchase_orders",
            requestConsequence,
            onApprove,
            onRequest,
            onReject,
          }}
        />
        <Link
          to="/approvals"
          className="inline-flex min-h-6 items-center gap-1 text-xs font-medium text-on-primary hover:underline md:min-h-0"
        >
          <ListChecks size={14} />
          {t("approvalQueueLink")}
        </Link>
      </div>
    </Card>
  );
}
