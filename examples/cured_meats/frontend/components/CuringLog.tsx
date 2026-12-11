import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Card, Input } from "@/module-sdk";
import type { SlotDataMap } from "@/module-sdk";
import { MODULE, addReading, ownFields, type LogEntry } from "../curing";

/**
 * The batch's log: what production announced (started, a portion, finished)
 * and the readings the cook writes. It is shown on batches made with the
 * calculator, which carry this module's fields; any other batch is left alone.
 */
export default function CuringLog({
  data,
}: {
  data: SlotDataMap["maker_batch_extra"];
}) {
  const { t } = useTranslation(MODULE);
  const { order } = data;
  const own = ownFields(order.meta_data);
  const [log, setLog] = useState<LogEntry[]>(
    Array.isArray(own.log) ? (own.log as LogEntry[]) : [],
  );
  const [temperature, setTemperature] = useState("");
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);

  if (!("log" in own)) return null;

  const add = async () => {
    setFailed(false);
    try {
      setLog(await addReading(order.id, temperature, note));
      setTemperature("");
      setNote("");
    } catch {
      setFailed(true);
    }
  };

  const line = (entry: LogEntry): string =>
    entry.event === "reading"
      ? t("log.reading", { temperature: entry.temperature_c }) +
        (entry.note ? ` — ${entry.note}` : "")
      : entry.event === "portion_added"
        ? t("log.portion_added", { qty: entry.qty })
        : entry.event === "batch_finished"
          ? t("log.batch_finished", { out: entry.came_out })
          : t("log.batch_started");

  return (
    <Card className="p-4 space-y-3" data-testid="cured-meats-log">
      <h3 className="text-sm font-semibold text-on">{t("log.title")}</h3>
      {log.length === 0 ? (
        <p className="text-sm text-on-muted">{t("log.empty")}</p>
      ) : (
        <ul className="space-y-1 text-sm text-on">
          {log.map((entry, index) => (
            <li key={`${entry.at ?? index}-${entry.event}`}>{line(entry)}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <Input
          label={t("log.temperature")}
          inputMode="decimal"
          value={temperature}
          onChange={(event) => setTemperature(event.target.value)}
        />
        <Input
          label={t("log.note")}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!temperature.trim()}
          onClick={() => void add()}
        >
          {t("log.add")}
        </Button>
      </div>
      {failed && (
        <p className="text-sm text-red-600" role="alert">
          {t("log.addFailed")}
        </p>
      )}
    </Card>
  );
}
