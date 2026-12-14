import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import type { ReceiveDraftLine } from "./receiveDraft";

/** Says why a scanned code left a row's lot empty, until one is typed. */
export function LotUnclearNote({
  line,
  className,
}: {
  line: ReceiveDraftLine;
  className?: string;
}) {
  const { t } = useTranslation("warehouse");
  if (!line.lotUnclear || line.batchNumber) return null;
  return (
    <p role="status" className={cn("text-sm text-on-warning", className)}>
      {t("receive.lotUnclear")}
    </p>
  );
}
