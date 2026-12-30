import type { Ref } from "react";
import { useTranslation } from "react-i18next";
import { Clock } from "lucide-react";

import { Button, Card, formatLocale } from "@/module-public-sdk";

import { formatDay, oneFullStop } from "../../lib/format";

/** Which order the form is changing, and the way out of the change. */
export function ChangingNotice({
  headingRef,
  number,
  stale,
  leftOut,
  onDrop,
}: {
  headingRef?: Ref<HTMLHeadingElement>;
  number: string;
  /** The order stopped waiting, so it cannot be changed. */
  stale: boolean;
  /** Names of its lines that are not on offer. */
  leftOut: string[];
  onDrop: () => void;
}) {
  const { t } = useTranslation("order_link");

  return (
    <Card
      role={stale ? "alert" : undefined}
      className="flex flex-col items-start gap-2 p-4 text-sm text-on lg:col-span-2"
    >
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="m-0 scroll-mt-8 text-sm md:text-base font-semibold"
      >
        {stale
          ? t("public.notWaitingTitle", { number })
          : t("public.changingTitle", { number })}
      </h2>
      <p className="m-0">
        {stale
          ? t("public.notWaitingBody", { number })
          : t("public.changingBody", { number })}
      </p>
      {leftOut.length ? (
        <p className="m-0 text-on-warning">
          {t("public.leftOut", { names: leftOut.join(", ") })}
        </p>
      ) : null}
      <Button type="button" variant="outline" onClick={onDrop}>
        {t(stale ? "public.sendSeparately" : "public.keepAsWas")}
      </Button>
    </Card>
  );
}

/** The day in the form cannot be delivered on. */
export function DayNotice({
  day,
  earliest,
  unsent,
}: {
  day: string;
  earliest: string;
  /** Nothing was pressed yet, so there is no unsent order to speak of. */
  unsent: boolean;
}) {
  const { t } = useTranslation("order_link");

  return (
    <div
      role="alert"
      className="flex gap-3 rounded-lg border border-border bg-amber-100 p-4 text-sm text-on lg:col-span-2"
    >
      <Clock size={20} aria-hidden className="shrink-0 text-on-warning" />
      <div className="flex min-w-0 flex-col gap-1">
        {unsent ? (
          <p className="m-0">
            {t("public.changeDayPassed", {
              day: formatDay(day, formatLocale()),
            })}
          </p>
        ) : (
          <>
            <p className="m-0 font-semibold">{t("public.dayPassedTitle")}</p>
            <p className="m-0">
              {oneFullStop(
                t("public.dayPassedBody", {
                  day: formatDay(earliest, formatLocale()),
                }),
              )}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
