import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";

/** What the phone counted first on a receipt that then had to wait. */
export interface UnsavedCount {
  product: string;
  /** Absent for a scan, which names the product alone. */
  quantity?: number;
  unit?: string | null;
}

/** The router state that carries it to the receipt's page. */
export interface UnsavedCountState {
  unsavedCount?: UnsavedCount;
}

/**
 * Says on a receipt waiting for approval that the count which opened it was
 * not saved: nothing can be counted on it before the approval.
 */
export default function UnsavedCountNotice({ status }: { status: string }) {
  const { t } = useTranslation("warehouse");
  const count = (useLocation().state as UnsavedCountState | null)?.unsavedCount;
  if (!count || status !== "PENDING_APPROVAL") return null;
  const counted = [
    count.product,
    count.quantity === undefined
      ? null
      : formatQuantityLocalized(t, count.quantity, count.unit),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <p
      role="status"
      className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-on-warning [overflow-wrap:anywhere]"
    >
      {t("receiving.phone.countNotSaved", { counted })}
    </p>
  );
}
