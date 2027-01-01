import { CheckCircle, AlertCircle } from "lucide-react";
import { RefusedRows } from "@/module-sdk";
import { formatQuantityValue } from "@/utils/formatters";
import type { components } from "@/types/api-generated";

interface ColumnMapping {
  name: string;
  brand: string;
  barcode: string;
  sku: string;
  quantity: string;
  uom_symbol: string;
  unit_price: string;
  tax_rate: string;
  batch_number: string;
  expiry_date: string;
}

interface PreviewRow {
  [key: string]: string | number | null;
}

export type ImportResult = components["schemas"]["DocumentImportLinesResponse"];

type TFunc = (key: string, options?: Record<string, unknown>) => string;

interface PreviewViewProps {
  sourceLabel: string;
  totalRows: number;
  headers: string[];
  mapping: ColumnMapping;
  /**
   * The first rows with a date-shaped column written as the day that will be
   * stored; the expiry column shows this reading.
   */
  previewRows: PreviewRow[];
  /** The same rows as the file writes them, for every other column. */
  previewRowsAsWritten?: PreviewRow[];
  onChangeMapping: (field: keyof ColumnMapping, value: string) => void;
  /** No column name is one a sheet usually carries. */
  headersUnknown?: boolean;
  columnMappingForm: React.ReactNode;
  createStubsForUnmatched: boolean;
  /**
   * Creating templates needs `items:write`; without it the offer is withheld,
   * and the backend refuses the flag.
   */
  canCreateStubs: boolean;
  onToggleCreateStubs: (value: boolean) => void;
  t: TFunc;
}

export function ImportPreviewView({
  sourceLabel,
  totalRows,
  mapping,
  previewRows,
  previewRowsAsWritten,
  onChangeMapping: _onChangeMapping,
  columnMappingForm,
  headersUnknown,
  createStubsForUnmatched,
  canCreateStubs,
  onToggleCreateStubs,
  t,
}: PreviewViewProps) {
  return (
    <>
      <div className="flex items-center justify-between p-3 bg-surface-raised rounded-lg">
        <span className="text-sm font-medium truncate">{sourceLabel}</span>
        <span className="text-xs text-on-muted">
          {t("warehouse:import.rowsRead")}:{" "}
          {t("warehouse:import.rowCount", { count: totalRows })}
        </span>
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold">
          {t("warehouse:import.columnMapping")}
        </h3>
        {headersUnknown && (
          <p role="status" className="text-xs text-on-warning">
            {t("warehouse:import.firstLineNote")}
          </p>
        )}
        {columnMappingForm}
      </div>

      {canCreateStubs && (
        <label className="flex items-start gap-2 text-xs text-on-secondary cursor-pointer select-none">
          <input
            type="checkbox"
            checked={createStubsForUnmatched}
            onChange={(e) => onToggleCreateStubs(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-border text-primary-600 focus:ring-ring"
          />
          <span>
            <strong className="text-on font-medium">
              {t("warehouse:import.createStubsLabel")}
            </strong>
            <br />
            <span>{t("warehouse:import.createStubsHint")}</span>
          </span>
        </label>
      )}
      {!canCreateStubs && (
        <p className="text-xs text-on-secondary">
          {t("warehouse:import.createStubsDenied")}
        </p>
      )}

      {previewRows.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">
            {t("warehouse:import.preview")}
          </h3>
          <div className="border border-border rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-surface-raised">
                <tr>
                  <th scope="col" className="px-2 py-1 text-left">
                    #
                  </th>
                  <th scope="col" className="px-2 py-1 text-left">
                    {t("warehouse:import.name")}
                  </th>
                  <th scope="col" className="px-2 py-1 text-left">
                    {t("warehouse:import.barcode")}
                  </th>
                  <th scope="col" className="px-2 py-1 text-left">
                    {t("warehouse:import.quantity")}
                  </th>
                  {mapping.expiry_date && (
                    <th scope="col" className="px-2 py-1 text-left">
                      {t("warehouse:import.expiryDate")}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {previewRows.slice(0, 5).map((row, idx) => {
                  // A date-shaped column is a batch or a serial as often as an
                  // expiry, so only the expiry column shows the stored day.
                  const written = previewRowsAsWritten?.[idx] ?? row;
                  return (
                    <tr key={idx} className="border-t border-border">
                      <td className="px-2 py-1">{idx + 1}</td>
                      <td className="px-2 py-1">
                        {String(written[mapping.name] || "")}
                      </td>
                      <td className="px-2 py-1 font-mono">
                        {String(written[mapping.barcode] || "")}
                      </td>
                      <td className="px-2 py-1">
                        {String(written[mapping.quantity] || "1")}
                      </td>
                      {mapping.expiry_date && (
                        <td className="px-2 py-1">
                          {String(row[mapping.expiry_date] || "")}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

interface ResultViewProps {
  result: ImportResult;
  t: TFunc;
}

/** How many refusals the dialog lists; the file holds them all. */
const LISTED_ERRORS = 5;

/** How many matched products the result names before it counts the rest. */
const LISTED_MATCHES = 5;

/**
 * Names which product each matched row became; a count alone would send the
 * reader into the document to look.
 */
function MatchedProducts({
  lines,
  t,
}: {
  lines: ImportResult["lines"];
  t: TFunc;
}) {
  const matched = lines.filter((line) => line.product_name);
  if (matched.length === 0) return null;
  const rest = matched.length - LISTED_MATCHES;
  return (
    <ul className="space-y-1 text-xs text-on-secondary">
      {matched.slice(0, LISTED_MATCHES).map((line) => (
        <li key={line.id} className="break-words">
          {line.name && line.name !== line.product_name
            ? `${line.name} → ${line.product_name}`
            : line.product_name}
        </li>
      ))}
      {rest > 0 && (
        <li className="text-on-muted">
          {t("warehouse:import.moreMatched", { count: rest })}
        </li>
      )}
    </ul>
  );
}

export function ImportResultView({ result, t }: ResultViewProps) {
  const listed = result.errors.slice(0, LISTED_ERRORS);
  const nothingImported = result.imported === 0;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4 p-4 bg-surface-raised rounded-lg">
        <div className="flex items-center gap-2">
          {nothingImported ? (
            <AlertCircle size={20} className="shrink-0 text-red-600" />
          ) : (
            <CheckCircle size={20} className="shrink-0 text-accent-600" />
          )}
          <span className="text-sm font-medium">
            {t("warehouse:import.linesImported", { count: result.imported })}
          </span>
        </div>
        {!nothingImported && (
          <div className="text-xs text-on-muted">
            {t("warehouse:import.matched", { count: result.matched })},{" "}
            {t("warehouse:import.unmatched", { count: result.unmatched })}
            {result.stubs_created > 0 && (
              <span className="ml-1 text-on-primary">
                ·{" "}
                {t("warehouse:import.stubsCreated", {
                  count: result.stubs_created,
                })}
              </span>
            )}
          </div>
        )}
      </div>

      <MatchedProducts lines={result.lines} t={t} />

      {listed.length > 0 && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg">
          <div className="flex items-center gap-2 mb-2">
            <AlertCircle size={16} className="text-red-600" />
            <span className="text-sm font-medium text-red-700">
              {t("warehouse:import.errorCount", {
                count: result.failed,
              })}
            </span>
          </div>
          <ul className="text-xs text-red-600 space-y-1">
            {listed.map((err, idx) => (
              <li key={idx}>
                {t("warehouse:import.row")} {err.row}: {err.error}
              </li>
            ))}
          </ul>
          <div className="mt-3">
            <RefusedRows
              failed={result.failed}
              shown={listed.length}
              file={result.refused_file}
            />
          </div>
        </div>
      )}

      {result.no_stock.length > 0 && (
        <div
          role="status"
          className="p-3 bg-amber-50 text-on-warning rounded-lg"
        >
          <div className="flex items-center gap-2 mb-2">
            <AlertCircle size={16} />
            <span className="text-sm font-medium">
              {t("warehouse:import.noStockCount", {
                count: result.no_stock.length,
              })}
            </span>
          </div>
          <p className="text-xs mb-1">{t("warehouse:import.noStockHint")}</p>
          <ul className="text-xs space-y-1">
            {result.no_stock.map((row) => (
              <li key={row.row}>
                {t("warehouse:import.row")} {row.row}: {row.name}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!nothingImported && (
        <div className="border border-border rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-surface-raised">
              <tr>
                <th scope="col" className="px-2 py-1 text-left">
                  #
                </th>
                <th scope="col" className="px-2 py-1 text-left">
                  {t("warehouse:import.name")}
                </th>
                <th scope="col" className="px-2 py-1 text-left">
                  {t("warehouse:import.brand")}
                </th>
                <th scope="col" className="px-2 py-1 text-left">
                  {t("warehouse:import.barcode")}
                </th>
                <th scope="col" className="px-2 py-1 text-left">
                  {t("warehouse:import.quantity")}
                </th>
                <th scope="col" className="px-2 py-1 text-left">
                  {t("warehouse:import.template")}
                </th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((line, idx) => (
                <tr key={line.id} className="border-t border-border">
                  <td className="px-2 py-1">{idx + 1}</td>
                  <td className="px-2 py-1">{line.name}</td>
                  <td className="px-2 py-1">{line.brand || "—"}</td>
                  <td className="px-2 py-1 font-mono">{line.barcode || "—"}</td>
                  <td className="px-2 py-1">
                    {formatQuantityValue(line.quantity)}
                  </td>
                  <td className="px-2 py-1">
                    {line.product_template_id ? (
                      <CheckCircle size={12} className="text-accent-600" />
                    ) : (
                      <span className="text-yellow-600">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
