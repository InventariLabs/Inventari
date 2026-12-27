import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Loader2,
  Check,
  Database,
  FileSpreadsheet,
  AlertCircle,
} from "lucide-react";
import { RefusedRows } from "./RefusedRows";
import type { ImportOutcome, ImportProgress } from "./types";

interface ImportProgressStepProps {
  isProcessing: boolean;
  importResult: ImportOutcome | null;
  /** "Please wait while we process your …" — the entity names itself. */
  waitText: string;
  /** "Added N …" — the entity counts itself. */
  addedText: (count: number) => string;
  /** The sentence under the title, when the entity counts more than
   *  additions — an import that also overwrote rows must not open with
   *  "Added 1 product." alone. Falls back to `addedText`. */
  summaryText?: string;
  /** How far a long import has got, once the server reports it. A sheet
   *  that runs in the background takes minutes; without a number the reader
   *  cannot tell a slow import from a stuck one. */
  progress?: ImportProgress | null;
  /** What the import founded beside the records, when the entity has any. */
  children?: ReactNode;
  /** `false` for a source that is a database file: no spreadsheet is drawn,
   *  and an error's number is not explained as a sheet's row. */
  fromSheet?: boolean;
}

export function ImportProgressStep({
  isProcessing,
  importResult,
  waitText,
  addedText,
  summaryText,
  progress,
  children,
  fromSheet = true,
}: ImportProgressStepProps) {
  const { t } = useTranslation(["common"]);
  const SourceIcon = fromSheet ? FileSpreadsheet : Database;
  if (isProcessing) {
    const percent =
      progress && progress.total > 0
        ? Math.min(100, Math.round((progress.processed / progress.total) * 100))
        : null;
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-4 md:gap-6">
        <div className="relative">
          <Loader2 size={64} className="text-primary-600 animate-spin" />
          <div className="absolute inset-0 flex items-center justify-center">
            <SourceIcon size={24} className="text-primary-400" />
          </div>
        </div>
        <div className="text-center">
          <h3 className="text-xl font-semibold text-on">
            {t("common:import.importing")}
          </h3>
          <p className="text-on-secondary text-sm mt-1">{waitText}</p>
        </div>
        {progress && percent !== null && (
          <div className="flex w-full max-w-sm items-center gap-3">
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-label={t("common:import.progress", {
                done: progress.processed,
                total: progress.total,
              })}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-raised"
            >
              <div
                className="h-full rounded-full bg-primary-600"
                style={{ width: `${percent}%` }}
              />
            </div>
            <span className="text-sm text-on-secondary tabular-nums">
              {t("common:import.progress", {
                done: progress.processed,
                total: progress.total,
              })}
            </span>
          </div>
        )}
      </div>
    );
  }

  if (!importResult) return null;

  // The server counts: total rows read, rows imported, rows refused. `failed`
  // is the server's number — the errors list is capped at ten, so counting it
  // under-reported mass failures.
  const errorCount = importResult.failed;
  const { updated = 0, skipped = 0 } = importResult;
  const plain = {
    box: "bg-surface border-border",
    labelTone: "text-on-muted",
    valueTone: "text-on",
  };
  const good = {
    box: "bg-accent-50 border-accent-100",
    labelTone: "text-on-success",
    valueTone: "text-on-success",
  };
  const bad = {
    box: "bg-red-50 border-red-100",
    labelTone: "text-on-danger",
    valueTone: "text-on-danger",
  };
  const tiles = [
    {
      label: t("common:import.statsTotal"),
      value: importResult.total,
      ...plain,
    },
    {
      label: t("common:import.statsImported"),
      value: importResult.imported,
      ...good,
    },
    ...(updated > 0
      ? [{ label: t("common:import.statsUpdated"), value: updated, ...good }]
      : []),
    ...(skipped > 0
      ? [{ label: t("common:import.statsSkipped"), value: skipped, ...plain }]
      : []),
    { label: t("common:import.statsFailed"), value: errorCount, ...bad },
  ];

  return (
    <div className="space-y-5 md:space-y-8 py-6 text-center">
      {/* Success icon */}
      <div className="w-20 h-20 bg-accent-50 text-accent-600 rounded-xl flex items-center justify-center mx-auto shadow-lg shadow-accent-100">
        <Check size={40} strokeWidth={3} />
      </div>

      {/* Title & description */}
      <div>
        <h3 className="text-base md:text-2xl font-semibold text-on">
          {t("common:import.complete")}
        </h3>
        <p className="text-on-secondary font-medium">
          {summaryText ?? addedText(importResult.imported)}
        </p>
      </div>

      {/* Every row read lands in one tile after the total, so the tiles add up
          to it. Each column starts from its own label, so a long word takes
          the room a short one leaves; more than three stand in pairs on a phone. */}
      <div
        className={
          tiles.length > 3
            ? "grid grid-cols-2 sm:flex sm:justify-center gap-2 sm:gap-4 max-w-lg mx-auto"
            : "grid grid-cols-[repeat(3,auto)] gap-2 sm:gap-4 max-w-sm mx-auto"
        }
      >
        {tiles.map(({ label, value, box, labelTone, valueTone }) => (
          <div
            key={label}
            className={`min-w-0 grow px-2 py-4 sm:px-4 rounded-2xl border ${box}`}
          >
            <p className={`text-xs font-medium break-words ${labelTone}`}>
              {label}
            </p>
            <p className={`text-xl font-semibold ${valueTone}`}>{value}</p>
          </div>
        ))}
      </div>

      {children}

      {/* Errors list */}
      {errorCount > 0 && (
        <div className="bg-red-50/50 p-6 rounded-xl border border-red-100 text-left max-w-md mx-auto">
          <p className="text-[10px] font-medium text-on-danger uppercase tracking-widest mb-3 flex items-center gap-2">
            <AlertCircle size={12} />
            {t("common:import.firstErrors")}
          </p>
          {fromSheet && (
            <p className="text-xs text-on-muted mb-3">
              {t("common:import.rowsCountedNote")}
            </p>
          )}
          <ul className="space-y-2">
            {importResult.errors.map((err) => (
              <li
                key={err.row}
                className="text-xs text-on-danger flex items-start gap-2"
              >
                <span className="font-medium shrink-0">#{err.row}:</span>
                <span>{err.error}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <RefusedRows
              failed={errorCount}
              shown={importResult.errors.length}
              file={importResult.refused_file}
            />
          </div>
        </div>
      )}
    </div>
  );
}
