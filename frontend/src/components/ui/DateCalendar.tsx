import { forwardRef, Suspense, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { lazyPart } from "@/lib/staleChunk";
import type { DateInputPanel } from "./DateInputPanel";

let fetched: typeof DateInputPanel | undefined;

/**
 * Fetches the calendar, which no screen waits for. A date field asks for it as
 * soon as it stands, so it is there when opened, also after the signal has gone.
 */
export const loadCalendar = () =>
  import("./DateInputPanel").then((m) => (fetched = m.DateInputPanel));

const LateCalendar = lazyPart(() =>
  loadCalendar().then((panel) => ({ default: panel })),
);

/** `DateInputPanel`, at once when it is here and after a short wait when not. */
export const DateCalendar = forwardRef<
  HTMLDivElement,
  ComponentProps<typeof DateInputPanel>
>(function DateCalendar(props, ref) {
  const { t } = useTranslation(["common"]);
  // Chosen once: swapping while open would lose the day the keys stand on.
  const [Panel] = useState(() => fetched ?? LateCalendar);
  return (
    <Suspense
      fallback={
        <p className="p-4 text-sm text-on-muted">
          {t("common:messages.loading")}
        </p>
      }
    >
      <Panel {...props} ref={ref} />
    </Suspense>
  );
});
