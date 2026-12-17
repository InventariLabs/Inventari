import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  FormSheetFooter,
  Sheet,
  SheetBody,
  SheetHeader,
  Textarea,
  formatDateInZone,
  formatQuantityLocalized,
  formatDateTime,
  useFormGuard,
} from "@/module-sdk";

import type { Order } from "../api/sales";
import { useEndOrder } from "../hooks/useSales";
import { useMoney } from "../lib/money";

const REASONS = ["twice", "day", "gone", "other"] as const;
type Reason = (typeof REASONS)[number];

const REASON_KEYS = {
  twice: "refuse.reasons.twice",
  day: "refuse.reasons.day",
  gone: "refuse.reasons.gone",
  other: "refuse.reasons.other",
} as const;

/** Refusing a customer's waiting order, with the reason the customer reads. */
export function RefuseSheet({
  order,
  onClose,
}: {
  order: Order;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const end = useEndOrder();
  const [picked, setPicked] = useState<Reason | null>(null);
  const [reason, setReason] = useState("");
  useFormGuard(reason.trim() !== "", t("guardName"));
  const { asked, same_as: sameAs } = order;
  const title = t("refuse.title", { number: order.number });

  const pick = (next: Reason) => {
    setPicked(next);
    setReason(
      {
        twice: sameAs
          ? t("refuse.texts.twiceAs", { number: sameAs.number })
          : t("refuse.texts.twice"),
        day: t("refuse.texts.day"),
        gone: t("refuse.texts.gone"),
        other: "",
      }[next],
    );
  };
  const save = () => {
    if (!reason.trim()) return;
    end.mutate(
      {
        id: order.id,
        action: "refuse",
        version: order.version,
        reason: reason.trim(),
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <SheetBody className="flex flex-col gap-4 p-4">
          <p className="m-0 text-sm text-on-muted break-words">
            {[
              order.partner_name,
              t("refuse.viaLink"),
              formatDateTime(order.created_at),
            ].join(" · ")}
          </p>
          {asked ? (
            <div className="rounded-lg border border-border p-3 text-sm">
              <p className="m-0 break-words">
                {asked.lines
                  .map(
                    (line) =>
                      `${formatQuantityLocalized(t, line.quantity, line.unit)} × ${line.name}`,
                  )
                  .join(", ")}
              </p>
              <p className="m-0 mt-1 text-on-muted">
                {[
                  asked.wanted_date
                    ? t("history.forDay", {
                        date: formatDateInZone(asked.wanted_date, undefined),
                      })
                    : null,
                  money(asked.total_gross, order.currency),
                  sameAs
                    ? t("refuse.sameAs", {
                        number: sameAs.number,
                        when: formatDateTime(sameAs.created_at),
                      })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          ) : null}
          <div
            role="group"
            aria-label={t("refuse.quick")}
            className="flex flex-col gap-2"
          >
            <span className="text-sm font-semibold">{t("refuse.quick")}</span>
            <span className="flex flex-wrap gap-2">
              {REASONS.map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={picked === value ? "success" : "outline"}
                  aria-pressed={picked === value}
                  onClick={() => pick(value)}
                >
                  {t(REASON_KEYS[value])}
                </Button>
              ))}
            </span>
          </div>
          <div>
            <Textarea
              label={t("refuse.reason")}
              required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="m-0 mt-1 text-sm text-on-muted">
              {order.origin === "link" && !order.partner_email
                ? t("refuse.hintNoEmail")
                : t("refuse.hint")}
            </p>
          </div>
          <p className="m-0 text-sm text-on-secondary">{t("refuse.effect")}</p>
        </SheetBody>
        <FormSheetFooter
          isPending={end.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={t("refuse.submit")}
          submitDisabled={!reason.trim()}
          onCancel={onClose}
          onSubmit={save}
        />
      </form>
    </Sheet>
  );
}
