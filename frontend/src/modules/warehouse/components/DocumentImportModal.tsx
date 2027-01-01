import { extractApiError } from "@/lib/errors";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  TabsPanels,
} from "@/components/ui/Tabs";
import { useHasPermission } from "@/hooks/useHasPermission";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { api } from "@/lib/api/client";
import { invalidation } from "@/lib/api/invalidation";
import { validateFileSize } from "@/utils/fileValidation";
import { ClipboardPaste, Loader2, Upload, X } from "lucide-react";
import { ColumnMappingForm } from "./ColumnMappingForm";
import { ImportPastePanel } from "./ImportPastePanel";
import {
  type ImportResult,
  ImportPreviewView,
  ImportResultView,
} from "./ImportPreviewSections";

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

type SourceMode = "file" | "paste";

/** Where the lines go: into a saved draft, or back to a form with none yet. */
type ImportTarget =
  | { documentId: string }
  | {
      /** Decides whether each line needs a stock record. */
      documentType: string;
      /** The shelf those stock records stand on. */
      sourceLocationId?: string;
      /**
       * The form already holds typed work. A session that ends during the
       * import loses it too, so the refusal says so.
       */
      holdsUnsavedWork?: boolean;
    };

type DocumentImportModalProps = ImportTarget & {
  /** The tab the sheet opens on: the one the pressed control named. */
  initialSource?: SourceMode;
  onClose: () => void;
  /**
   * The import is done: a draft was written to (re-read it), or the result's
   * lines are the form's to add.
   */
  onImported?: (result: ImportResult) => void;
};

const EMPTY_MAPPING: ColumnMapping = {
  name: "",
  brand: "",
  barcode: "",
  sku: "",
  quantity: "",
  uom_symbol: "",
  unit_price: "",
  tax_rate: "",
  batch_number: "",
  expiry_date: "",
};

const EMPTY_ANALYSIS: AnalyzeResponse = {
  headers: [],
  preview_rows: [],
  preview_rows_as_written: [],
  total_rows: 0,
};

/** One id, so the reading that succeeds takes this refusal off the screen. */
const NO_ROWS_TOAST = "document-import-no-rows";

/** Header names spreadsheets use for each field, in several languages. */
const HEADER_ALIASES: Record<keyof ColumnMapping, string[]> = {
  name: [
    "name",
    "product",
    "product name",
    "item",
    "item name",
    "nazwa",
    "produkt",
    "produktname",
    "nom",
    "désignation",
    "designation",
    "nombre",
    "producto",
    "nome",
  ],
  quantity: [
    "quantity",
    "qty",
    "received",
    "arrived",
    "qty received",
    "ilosc",
    "ilość",
    "ilosc przyjeta",
    "ilość przyjęta",
    "menge",
    "quantite",
    "quantité",
    "cantidad",
    "cantidad recibida",
    "quantidade",
  ],
  barcode: [
    "barcode",
    "ean",
    "kod kreskowy",
    "strichcode",
    "code barre",
    "code-barres",
    "codigo de barras",
    "código de barras",
  ],
  sku: [
    "sku",
    "code",
    "kod",
    "artikelnummer",
    "reference",
    "référence",
    "referencia",
  ],
  brand: ["brand", "marka", "hersteller", "marque", "marca"],
  uom_symbol: [
    "unit",
    "uom",
    "unit of measure",
    "jednostka",
    "einheit",
    "unite",
    "unité",
    "unidad",
  ],
  unit_price: [
    "price",
    "unit price",
    "cena",
    "cena netto",
    "preis",
    "prix",
    "precio",
  ],
  tax_rate: ["tax", "vat", "tax rate", "stawka vat", "mwst", "tva", "iva"],
  batch_number: [
    "batch",
    "lot",
    "batch number",
    "partia",
    "charge",
    "lot number",
    "lote",
  ],
  expiry_date: [
    "expiry",
    "expiry date",
    "best before",
    "data waznosci",
    "data ważności",
    "wazne do",
    "ważne do",
    "haltbarkeit",
    "peremption",
    "péremption",
    "caducidad",
  ],
};

/** Lowercase, accent-folded, single-spaced: "Data ważności" and "data waznosci" are one alias. */
function normalizeHeader(header: string): string {
  return header
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/**
 * The mapping a pasted or uploaded sheet starts with, so "name, quantity" needs
 * no matching by hand. Every select stays editable, and a header the aliases do
 * not know stays unmapped.
 */
export function guessMapping(headers: string[]): ColumnMapping {
  const normalized = headers.map(normalizeHeader);
  const used = new Set<number>();
  const mapping: ColumnMapping = { ...EMPTY_MAPPING };
  const order: Array<keyof ColumnMapping> = [
    "name",
    "quantity",
    "barcode",
    "sku",
    "uom_symbol",
    "unit_price",
    "tax_rate",
    "batch_number",
    "expiry_date",
    "brand",
  ];
  for (const field of order) {
    const aliases = HEADER_ALIASES[field];
    const index = normalized.findIndex(
      (header, position) => !used.has(position) && aliases.includes(header),
    );
    if (index < 0) continue;
    used.add(index);
    mapping[field] = headers[index];
  }
  return mapping;
}

interface AnalyzeResponse {
  headers: string[];
  preview_rows: PreviewRow[];
  preview_rows_as_written: PreviewRow[];
  total_rows: number;
}

/** Tells the read-only endpoints which document the rows are for. */
function newDocumentFields(target: ImportTarget): Record<string, string> {
  if ("documentId" in target) return {};
  return {
    type: target.documentType,
    ...(target.sourceLocationId
      ? { source_location_id: target.sourceLocationId }
      : {}),
  };
}

/**
 * Into an unsaved document the rows are only read, unless products are to be
 * created for unmatched rows. A session that ends during such a read still
 * takes a filled-in form with it, so then the refusal keeps saying the work was
 * not saved.
 */
function importReadsOnly(target: ImportTarget, stubs: boolean): boolean {
  return !stubs && !("holdsUnsavedWork" in target && target.holdsUnsavedWork);
}

/** Where a sheet is dropped or picked; the text names what the pointer can do. */
function FileZone({
  onChange,
}: {
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  const { t } = useTranslation("warehouse");
  // A finger can neither drop a file on the zone nor click it.
  const touch = useMediaQuery("(pointer: coarse)");

  const handleDrop = useCallback(
    async (event: React.DragEvent<HTMLElement>) => {
      event.preventDefault();
      const droppedFile = event.dataTransfer.files?.[0];
      if (!droppedFile) return;
      const input = document.getElementById(
        "document-import-file-input",
      ) as HTMLInputElement;
      if (input) {
        const dt = new DataTransfer();
        dt.items.add(droppedFile);
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    },
    [],
  );

  return (
    <label
      htmlFor="document-import-file-input"
      className="relative has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring block border border-dashed border-border rounded-xl p-8 text-center cursor-pointer hover:border-primary-300 transition-colors"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      <Upload size={48} className="mx-auto text-on-muted mb-4" />
      <span className="block text-on-secondary">
        {t(touch ? "import.chooseFile" : "import.dropFile")}
      </span>
      <input
        id="document-import-file-input"
        type="file"
        accept=".csv,.xlsx,.xls"
        className="sr-only"
        onChange={onChange}
      />
    </label>
  );
}

interface LeaveButtonProps {
  /** Set once a sheet was read: the way back to the file or the pasted text. */
  onBack?: () => void;
  onClose: () => void;
  isDone: boolean;
  /** While a request runs, which going back would leave behind. */
  disabled: boolean;
}

function LeaveButton({ onBack, onClose, isDone, disabled }: LeaveButtonProps) {
  const { t } = useTranslation(["warehouse", "common"]);
  if (onBack && !isDone) {
    return (
      <Button variant="outline" onClick={onBack} disabled={disabled}>
        {t("common:actions.back")}
      </Button>
    );
  }
  return (
    <Button variant="outline" onClick={onClose}>
      {isDone ? t("import.close") : t("common:form.cancel")}
    </Button>
  );
}

export function DocumentImportModal(props: DocumentImportModalProps) {
  const { onClose, onImported } = props;
  const documentId = "documentId" in props ? props.documentId : undefined;
  const { t } = useTranslation(["warehouse", "common"]);
  const queryClient = useQueryClient();
  const [sourceMode, setSourceMode] = useState<SourceMode>(
    props.initialSource ?? "file",
  );
  const [file, setFile] = useState<File | null>(null);
  // The paste box's text, held here so it is still there after going back.
  const [draft, setDraft] = useState("");
  const [pasteText, setPasteText] = useState<string>("");
  // Kept whole, so the headers, the rows in both readings and the count always
  // come from one response.
  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null);
  const {
    headers,
    preview_rows: previewRows,
    preview_rows_as_written: previewRowsAsWritten,
    total_rows: totalRows,
  } = analysis ?? EMPTY_ANALYSIS;
  const [mapping, setMapping] = useState<ColumnMapping>(EMPTY_MAPPING);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const isBusy = isAnalyzing || isImporting;
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [createStubsForUnmatched, setCreateStubsForUnmatched] = useState(false);
  // Creating templates needs items:write; the backend refuses the flag without
  // it.
  const canCreateStubs = useHasPermission("items:write");

  const clearAnalysis = () => {
    setAnalysis(null);
    setMapping(EMPTY_MAPPING);
    setImportResult(null);
  };

  /**
   * False, with the reason said, when there is no row under the column names:
   * the mapping step would have nothing to map or import.
   */
  const showAnalysis = useCallback(
    (data: AnalyzeResponse): boolean => {
      if (data.total_rows === 0) {
        toast.error(t("import.noRows"), { id: NO_ROWS_TOAST });
        return false;
      }
      toast.dismiss(NO_ROWS_TOAST);
      setAnalysis(data);
      setMapping(guessMapping(data.headers));
      setImportResult(null);
      return true;
    },
    [t],
  );

  const backToSource = () => {
    setFile(null);
    setPasteText("");
    clearAnalysis();
  };

  const handleFileChange = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const selectedFile = event.target.files?.[0];
      if (!selectedFile || !validateFileSize(selectedFile)) return;

      setFile(selectedFile);
      setPasteText("");
      setIsAnalyzing(true);
      clearAnalysis();
      try {
        const formData = new FormData();
        formData.append("file", selectedFile);
        const response = await api.post<AnalyzeResponse>(
          `/warehouse/import/analyze`,
          formData,
        );
        if (!showAnalysis(response.data)) setFile(null);
      } catch (error) {
        // The file was not read: dropping it keeps "<name> — 0 rows" from
        // passing for an analysis of an empty file.
        setFile(null);
        toast.error(extractApiError(error, t("import.analyzeError")));
      } finally {
        setIsAnalyzing(false);
      }
    },
    [t, showAnalysis],
  );

  const handleParsePaste = useCallback(
    async (text: string) => {
      setFile(null);
      setIsAnalyzing(true);
      clearAnalysis();
      try {
        const response = await api.post<AnalyzeResponse>(
          `/warehouse/import/parse-paste`,
          { text },
          { readOnly: true },
        );
        // Only once the text has been read: setting it earlier swaps the tabs
        // for the preview mid-request and unmounts the paste panel, taking a
        // refused sheet with it.
        if (showAnalysis(response.data)) setPasteText(text);
      } catch (error) {
        toast.error(extractApiError(error, t("import.parseError")));
      } finally {
        setIsAnalyzing(false);
      }
    },
    [t, showAnalysis],
  );

  const handleMappingChange = (field: keyof ColumnMapping, value: string) => {
    setMapping((prev) => ({ ...prev, [field]: value }));
  };

  const handleImport = async () => {
    // A sheet kept by code alone ("code,quantity") has no name column; the
    // backend finds the product by its SKU or barcode.
    const isValidMapping = [mapping.name, mapping.sku, mapping.barcode].some(
      (column) => column && headers.includes(column),
    );
    if (!isValidMapping) {
      toast.error(t("import.productColumnRequired"));
      return;
    }

    const stubs = createStubsForUnmatched && canCreateStubs;
    const readOnly = importReadsOnly(props, stubs);

    setIsImporting(true);
    try {
      let response;
      if (sourceMode === "file" && file) {
        if (!validateFileSize(file)) return;
        const formData = new FormData();
        formData.append("file", file);
        formData.append("mapping_json", JSON.stringify(mapping));
        if (stubs) {
          formData.append("create_stubs_for_unmatched", "true");
        }
        for (const [key, value] of Object.entries(newDocumentFields(props))) {
          formData.append(key, value);
        }
        response = documentId
          ? await api.post<ImportResult>(
              `/warehouse/documents/${documentId}/import-lines`,
              formData,
            )
          : await api.post<ImportResult>(`/warehouse/import/lines`, formData, {
              readOnly,
            });
      } else if (sourceMode === "paste" && pasteText) {
        const body = {
          text: pasteText,
          mapping_json: mapping,
          create_stubs_for_unmatched: stubs,
          ...newDocumentFields(props),
        };
        response = documentId
          ? await api.post<ImportResult>(
              `/warehouse/documents/${documentId}/import-paste`,
              body,
            )
          : await api.post<ImportResult>(
              `/warehouse/import/lines/paste`,
              body,
              { readOnly },
            );
      } else {
        return;
      }
      setImportResult(response.data);
      // The import is a write through its own endpoint, so nothing else
      // refreshes the document card behind this sheet.
      if (documentId) invalidation.documents(queryClient, documentId);
      onImported?.(response.data);
      // "Imported 3 lines" also counts rows the catalogue never matched, so
      // whenever a row was left behind say how many matched and how many did
      // not.
      const { imported, matched, unmatched, failed } = response.data;
      if (unmatched > 0 || failed > 0) {
        const counts = [t("import.matched", { count: matched })];
        if (unmatched > 0) {
          counts.push(t("import.unmatched", { count: unmatched }));
        }
        if (failed > 0) {
          counts.push(t("import.errorCount", { count: failed }));
        }
        toast.warning(counts.join(" · "));
      } else {
        toast.success(t("import.success", { count: imported }));
      }
    } catch (error) {
      toast.error(extractApiError(error, t("import.error")));
    } finally {
      setIsImporting(false);
    }
  };

  const hasSource =
    (sourceMode === "file" && file) || (sourceMode === "paste" && pasteText);

  const sourceLabel =
    sourceMode === "file"
      ? (file?.name ?? "")
      : pasteText
        ? t("import.pastedText")
        : "";

  return (
    <Sheet
      open
      onClose={onClose}
      maxWidth="3xl"
      backdropOpacity={60}
      aria-label={t("import.title")}
    >
      <div className="flex items-center justify-between p-4 border-b border-border">
        <h2 className="text-base md:text-lg font-semibold">
          {t("import.title")}
        </h2>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t("common:actions.close")}
        >
          <X size={20} />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {!hasSource && !importResult ? (
          <Tabs
            defaultValue="file"
            value={sourceMode}
            onValueChange={(v) => setSourceMode(v as SourceMode)}
          >
            {/* On a phone a tab is as wide as its label needs: an equal half
                would take the missing room from the icon. */}
            <TabsList className="w-full">
              <TabsTrigger value="file" className="flex-[1_0_auto] md:flex-1">
                <Upload size={16} />
                {t("import.fileTab")}
              </TabsTrigger>
              <TabsTrigger value="paste" className="flex-[1_0_auto] md:flex-1">
                <ClipboardPaste size={16} />
                {t("import.pasteTab")}
              </TabsTrigger>
            </TabsList>
            {/* One shared cell: the tabs differ in height, and the centred
                sheet would jump on every switch. */}
            <TabsPanels className="mt-4">
              <TabsContent value="file" stacked className="mt-0">
                <FileZone onChange={handleFileChange} />
              </TabsContent>
              <TabsContent value="paste" stacked className="mt-0">
                <ImportPastePanel
                  text={draft}
                  onTextChange={setDraft}
                  onParse={handleParsePaste}
                  isParsing={isAnalyzing}
                />
              </TabsContent>
            </TabsPanels>
          </Tabs>
        ) : importResult ? (
          <ImportResultView result={importResult} t={t} />
        ) : (
          <ImportPreviewView
            sourceLabel={sourceLabel}
            totalRows={totalRows}
            headers={headers}
            mapping={mapping}
            previewRows={previewRows}
            previewRowsAsWritten={previewRowsAsWritten}
            onChangeMapping={handleMappingChange}
            headersUnknown={Object.values(guessMapping(headers)).every(
              (column) => !column,
            )}
            columnMappingForm={
              <ColumnMappingForm
                mapping={mapping}
                headers={headers}
                onChange={handleMappingChange}
              />
            }
            createStubsForUnmatched={createStubsForUnmatched}
            canCreateStubs={canCreateStubs}
            onToggleCreateStubs={setCreateStubsForUnmatched}
            t={t}
          />
        )}
      </div>

      <div className="bar-controls flex items-center justify-end gap-2 p-4 border-t border-border">
        <LeaveButton
          onBack={hasSource ? backToSource : undefined}
          onClose={onClose}
          isDone={!!importResult}
          disabled={isBusy}
        />
        {!importResult && (
          <Button
            onClick={handleImport}
            disabled={
              !hasSource ||
              !(mapping.name || mapping.sku || mapping.barcode) ||
              isBusy
            }
            isLoading={isImporting}
          >
            {isImporting ? (
              <Loader2 size={16} className="animate-spin" />
            ) : null}
            {t("import.import")}
          </Button>
        )}
      </div>
    </Sheet>
  );
}
