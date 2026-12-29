/** What a new booking takes from the customer's request it is made from. */
import { useTranslation } from "react-i18next";

import { formatDateInZone, useOrganizationTimezone } from "@/module-sdk";

import type { RequestDetail } from "../api/customerPage";
import type { LineDraft } from "./BookingFormSections";
import { Clashes, thingsText } from "./RequestFacts";

/**
 * A request's lines as drafts. A thing that has left the register has nothing to
 * book and is left out; the hint above the form still names it.
 */
export function linesAsked(
  request: RequestDetail,
  newKey: () => number,
): LineDraft[] {
  return request.lines.flatMap((line): LineDraft[] => {
    if (!line.item_id && !line.model) return [];
    return [
      {
        key: newKey(),
        kind: line.item_id ? "asset" : "model",
        model: line.item_id ? "" : (line.model ?? ""),
        itemId: line.item_id ?? "",
        kitId: "",
        quantity: line.item_id ? 1 : line.quantity,
      },
    ];
  });
}

/** The client a request names, where the register holds nobody like them. */
export function suggestedBy(request?: RequestDetail) {
  if (!request?.name || request.client_id) return undefined;
  return {
    name: request.name,
    is_consumer: !request.is_company,
    tax_id: request.tax_id ?? "",
    phone: request.phone ?? "",
    email: request.email ?? "",
  };
}

/** What the customer asked for, above the form it filled. */
export function RequestHint({ request }: { request?: RequestDetail }) {
  const { t } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  if (!request) return null;
  if (request.status !== "WAITING") {
    return (
      <p className="m-0 rounded-lg bg-amber-100 p-3 text-sm text-on-warning">
        {t("requests.form.closed")}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-blue-50 p-3 text-sm text-on-info [overflow-wrap:anywhere]">
      <p className="m-0">
        {t("requests.form.from", {
          name: request.name,
          sent: formatDateInZone(request.created_at, timezone, {
            variant: "datetime",
          }),
        })}
      </p>
      <p className="m-0">{thingsText(request.lines)}</p>
      {request.delivery ? (
        <p className="m-0">
          {t("requests.delivery", { address: request.delivery_address ?? "" })}
        </p>
      ) : null}
      <Clashes request={request} />
    </div>
  );
}
