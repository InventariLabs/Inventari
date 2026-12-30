/** The parts of one customer's request, as a table cell, a phone row and a sheet say them. */
import { useTranslation } from "react-i18next";

import { Badge, formatQuantityLocale } from "@/module-sdk";

import type { RentalRequest } from "../api/customerPage";
import { dayRange } from "../lib/days";

/** Who asks: a company by name, a person by theirs, nobody once they withdrew. */
export function useRequesterName() {
  const { t } = useTranslation("rentals");
  return (request: RentalRequest) => request.name ?? t("requests.forgotten");
}

export function useRequestKind() {
  const { t } = useTranslation("rentals");
  return (request: RentalRequest) => {
    if (!request.is_company) return t("requests.person");
    return request.tax_id
      ? t("requests.companyNumber", { number: request.tax_id })
      : t("requests.company");
  };
}

export function thingsText(lines: { name: string; quantity: number }[]) {
  return lines
    .map((line) =>
      line.quantity > 1
        ? `${line.name} × ${formatQuantityLocale(line.quantity)}`
        : line.name,
    )
    .join(", ");
}

/** Where two requests for the same days want more than is free. */
export function Clashes({ request }: { request: RentalRequest }) {
  const { t, i18n } = useTranslation("rentals");
  return (
    <>
      {(request.clashes ?? []).map((clash) => (
        <p key={clash.name} className="m-0 text-sm text-on-warning">
          {t("requests.clash", {
            name: clash.name,
            days: dayRange(clash.start_date, clash.end_date, i18n.language),
            requests: clash.requests,
            asked: clash.asked,
            free: clash.free,
          })}
        </p>
      ))}
    </>
  );
}

const STATUS_COLOUR = {
  WAITING: "warning",
  ACCEPTED: "success",
  DECLINED: "secondary",
  EXPIRED: "secondary",
  WITHDRAWN: "secondary",
} as const;

const STATUS_WORD = {
  WAITING: "requests.status.WAITING",
  ACCEPTED: "requests.status.ACCEPTED",
  DECLINED: "requests.status.DECLINED",
  EXPIRED: "requests.status.EXPIRED",
  WITHDRAWN: "requests.status.WITHDRAWN",
} as const;

export function RequestStatusBadge({ request }: { request: RentalRequest }) {
  const { t } = useTranslation("rentals");
  return (
    <Badge variant={STATUS_COLOUR[request.status]}>
      {t(STATUS_WORD[request.status])}
    </Badge>
  );
}
