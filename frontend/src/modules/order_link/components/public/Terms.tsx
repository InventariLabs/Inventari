import { useTranslation } from "react-i18next";

import {
  Button,
  Card,
  Input,
  NativeSelect,
  Textarea,
  formatLocale,
} from "@/module-public-sdk";

import type { PageContent } from "../../api/publicOrder";
import { formatDay, oneFullStop, weekdayName } from "../../lib/format";

/** The wanted day, the customer's own number and the notes. */
export function Terms({
  content,
  days,
  day,
  passed,
  onDay,
  reference,
  onReference,
  note,
  onNote,
}: {
  content: PageContent;
  days: string[];
  day: string;
  /** The day shown is not one that can be delivered on. */
  passed: boolean;
  onDay: (day: string) => void;
  reference: string;
  onReference: (text: string) => void;
  note: string;
  onNote: (text: string) => void;
}) {
  const { t, i18n } = useTranslation("order_link");

  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="m-0 text-sm md:text-base font-semibold">
        {t("public.termsTitle")}
      </h2>
      <NativeSelect
        label={t("public.wantedDay")}
        required
        value={day}
        onChange={(event) => onDay(event.target.value)}
        description={oneFullStop(
          [
            t("public.earliest", {
              day: formatDay(content.earliest_day, formatLocale()),
            }),
            content.cutoff_hour === null
              ? ""
              : t("public.cutoff", { hour: content.cutoff_hour }),
            content.delivery_days.length === 7
              ? ""
              : t("public.deliveryDays", {
                  days: content.delivery_days
                    .map((weekday) => weekdayName(weekday, i18n.language))
                    .join(", "),
                }),
          ]
            .filter(Boolean)
            .join(" "),
        )}
      >
        <option value="">{t("public.chooseDay")}</option>
        {passed ? (
          <option value={day}>{formatDay(day, formatLocale())}</option>
        ) : null}
        {days.map((date) => (
          <option key={date} value={date}>
            {formatDay(date, formatLocale())}
          </option>
        ))}
      </NativeSelect>
      {passed ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => onDay(content.earliest_day)}
        >
          {t("public.useDay", {
            day: formatDay(content.earliest_day, formatLocale()),
          })}
        </Button>
      ) : null}
      {content.is_consumer ? null : (
        <Input
          label={t("public.reference")}
          placeholder={t("public.optional")}
          maxLength={100}
          value={reference}
          onChange={(event) => onReference(event.target.value)}
        />
      )}
      <Textarea
        label={t("public.notes")}
        placeholder={t("public.optional")}
        maxLength={1000}
        rows={2}
        value={note}
        onChange={(event) => onNote(event.target.value)}
      />
    </Card>
  );
}
