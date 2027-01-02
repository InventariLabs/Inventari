import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

import { LateBadge } from "./OrderStateBadge";
import { UrgentBadge } from "./Urgent";

const TONE = {
  info: "text-on-info",
  warning: "text-on-warning",
  danger: "text-on-danger",
};

/** One thing to do with an order, as a phone's row; the whole row opens the order. */
export function PhoneTodoRow({
  orderId,
  title,
  meta,
  status,
  tone,
  late,
  urgent,
  children,
}: {
  orderId: string;
  title: string;
  meta: string;
  status: string;
  tone: keyof typeof TONE;
  /** Past its promised date, where the status says something else. */
  late?: boolean;
  urgent?: boolean;
  /** What is short or promised. */
  children?: ReactNode;
}) {
  return (
    <li className="border-t border-border">
      <Link
        to={`/sales/orders/${orderId}`}
        className="flex items-center gap-3 px-4 py-3 text-inherit no-underline hover:bg-surface-raised"
      >
        <span className="min-w-0 flex-1 break-words">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="block text-xs text-on-secondary">{meta}</span>
          {children}
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <span className={`text-xs font-medium ${TONE[tone]}`}>
              {status}
            </span>
            {late ? <LateBadge /> : null}
            {urgent ? <UrgentBadge /> : null}
          </span>
        </span>
        <ChevronRight
          size={18}
          aria-hidden="true"
          className="shrink-0 text-on-muted"
        />
      </Link>
    </li>
  );
}
