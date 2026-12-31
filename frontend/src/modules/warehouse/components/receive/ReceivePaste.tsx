import { Suspense } from "react";
import { useTranslation } from "react-i18next";
import { lazyPart } from "@/module-sdk";
import { formatQuantityLocale } from "@/utils/formatters";
import type { ImportResult } from "@/modules/warehouse/components/ImportPreviewSections";
import {
  withImportedLines,
  type ImportedLine,
  type ReceiveDraftLine,
} from "./receiveDraft";

// Pasting rows is a desk task: a lazy chunk keeps the import dialog out of
// what a phone downloads to receive goods.
const DocumentImportModal = lazyPart(() =>
  import("@/modules/warehouse/components/DocumentImportModal").then(
    (module) => ({ default: module.DocumentImportModal }),
  ),
);

/** What a paste could not put on the sheet, said before the reader posts. */
export interface RefusedPaste {
  unmatched: ImportedLine[];
  errors: ImportResult["errors"];
}

export function PasteRefusedNotice({
  refused,
}: {
  refused: RefusedPaste | null;
}) {
  const { t } = useTranslation("warehouse");
  if (!refused) return null;
  const { unmatched, errors } = refused;
  return (
    <div
      role="alert"
      className="space-y-2 rounded-lg bg-amber-50 px-4 py-3 text-sm text-on-warning"
    >
      {unmatched.length > 0 && (
        <div>
          <p className="font-medium">
            {t("receive.importUnmatched", { count: unmatched.length })}
          </p>
          <ul className="mt-0.5 list-disc pl-5">
            {unmatched.map((row) => (
              <li key={row.id}>
                {t("receive.importUnmatchedRow", {
                  name: row.name || "—",
                  quantity: formatQuantityLocale(row.quantity),
                })}
              </li>
            ))}
          </ul>
          <p className="mt-1">{t("receive.importUnmatchedHint")}</p>
        </div>
      )}
      {errors.length > 0 && (
        <div>
          <p className="font-medium">
            {t("import.errorCount", { count: errors.length })}
          </p>
          <ul className="mt-0.5 list-disc pl-5">
            {errors.map((error) => (
              <li key={`${error.row}-${error.error}`}>
                {t("import.row")} {error.row}: {error.error}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The sheet after a paste, and what the paste could not put on it. */
function importOutcome(lines: ReceiveDraftLine[], result: ImportResult) {
  const applied = withImportedLines(lines, result.lines);
  const refused: RefusedPaste | null =
    applied.unmatched.length > 0 || result.errors.length > 0
      ? { unmatched: applied.unmatched, errors: result.errors }
      : null;
  return { lines: applied.lines, refused };
}

/** Rows read from a file or the clipboard, put on the sheet when it closes. */
export function ImportSheet(props: {
  open: boolean;
  target: { documentType: string; holdsUnsavedWork: boolean };
  lines: ReceiveDraftLine[];
  setLines: (lines: ReceiveDraftLine[]) => void;
  setRefused: (refused: RefusedPaste | null) => void;
  onClose: () => void;
}) {
  const { open, target, lines, setLines, setRefused, onClose } = props;
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <DocumentImportModal
        {...target}
        initialSource="paste"
        onClose={onClose}
        onImported={(result) => {
          const applied = importOutcome(lines, result);
          setLines(applied.lines);
          setRefused(applied.refused);
          onClose();
        }}
      />
    </Suspense>
  );
}
