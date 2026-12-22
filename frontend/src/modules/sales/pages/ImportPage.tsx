import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Upload } from "lucide-react";

import {
  Button,
  Card,
  NativeSelect,
  ReadOnlyNotice,
  RefusedRows,
  extractApiError,
  useCanWrite,
  useModulePageHeader,
} from "@/module-sdk";

import { useAnalyzeImport, useImportOrders } from "../hooks/useSales";
import { SalesTabs } from "../components/SalesTabs";

/** The columns an order sheet may carry: the customer, a product by SKU or barcode, and a quantity. */
const FIELDS = [
  "customer",
  "sku",
  "barcode",
  "quantity",
  "unit_price",
  "discount_percent",
  "customer_order_number",
  "promised_date",
] as const;

const FIELD_LABELS = {
  customer: "import.fields.customer",
  sku: "import.fields.sku",
  barcode: "import.fields.barcode",
  quantity: "import.fields.quantity",
  unit_price: "import.fields.unit_price",
  discount_percent: "import.fields.discount_percent",
  customer_order_number: "import.fields.customer_order_number",
  promised_date: "import.fields.promised_date",
} as const;

const GUESS: Record<(typeof FIELDS)[number], RegExp> = {
  customer: /customer|klient|kunde|cliente|client/i,
  sku: /sku|product|produkt|artikel|producto|produit|produto/i,
  barcode: /barcode|ean|kod/i,
  quantity: /qty|quantity|ilo|menge|cantidad|quantit|quantidade/i,
  unit_price: /price|cena|preis|prix|precio|pre[cç]o/i,
  discount_percent: /discount|rabat|rabatt|remise|descuento|desconto/i,
  customer_order_number: /order|zamówienie|bestell|commande|pedido/i,
  promised_date: /date|data|termin|datum|fecha/i,
};

export default function ImportPage() {
  const { t } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState(0);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const analyze = useAnalyzeImport();
  const run = useImportOrders();
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setHeader({ title: t("import.title") });
  }, [setHeader, t]);

  const pick = (chosen: File | null) => {
    setFile(chosen);
    setFileError(null);
    setHeaders([]);
    setMapping({});
    run.reset();
    if (!chosen) return;
    analyze.mutate(chosen, {
      onSuccess: (data) => {
        setHeaders(data.headers);
        setRows(data.total_rows);
        const guessed: Record<string, string> = {};
        for (const field of FIELDS) {
          const found = data.headers.find(
            (header) =>
              GUESS[field].test(header) &&
              !Object.values(guessed).includes(header),
          );
          if (found) guessed[field] = found;
        }
        setMapping(guessed);
      },
      onError: (error) => {
        setFile(null);
        setFileError(extractApiError(error, t("import.analyzeFailed")));
      },
    });
  };

  const ready = Boolean(
    mapping.customer && mapping.quantity && (mapping.sku || mapping.barcode),
  );
  const result = run.data;

  return (
    <div className="flex flex-col gap-5">
      <SalesTabs />
      <ReadOnlyNotice module="sales" />
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="m-0 text-base font-semibold">{t("import.heading")}</h2>
        <p className="m-0 text-sm text-on-muted">{t("import.hint")}</p>
        <p className="m-0 text-sm text-on-muted">
          {t("import.needs")}{" "}
          <Link
            to="/sales/guide"
            className="inline-flex min-h-6 items-center text-on-primary hover:underline"
          >
            {t("import.guideLink")}
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileInput}
            type="file"
            accept=".csv,.xlsx,.xls"
            aria-label={t("import.file")}
            disabled={!canWrite}
            onChange={(event) => {
              const chosen = event.target.files?.[0] ?? null;
              // Cleared, so choosing the same file again reads it again.
              event.target.value = "";
              pick(chosen);
            }}
            className="hidden"
          />
          <Button
            type="button"
            variant="outline"
            leftIcon={<Upload size={16} />}
            disabled={!canWrite}
            onClick={() => fileInput.current?.click()}
          >
            {t("import.chooseFile")}
          </Button>
          {file ? (
            <span className="min-w-0 break-words text-sm text-on-secondary">
              {file.name}
            </span>
          ) : null}
        </div>
        {fileError ? (
          <p role="alert" className="m-0 text-sm text-on-danger">
            {fileError}
          </p>
        ) : null}
      </Card>
      {headers.length > 0 && file ? (
        <Card className="flex flex-col gap-3 p-4">
          <h2 className="m-0 text-base font-semibold">
            {t("import.columns", { rows })}
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {FIELDS.map((field) => (
              <NativeSelect
                key={field}
                label={t(FIELD_LABELS[field])}
                // The star is drawn by the field, not typed into the text. A
                // row needs a product by SKU or by barcode, so whichever of
                // the two the mapping does not fill is the one asked for.
                required={
                  field === "customer" ||
                  field === "quantity" ||
                  (field === "sku" && !mapping.barcode) ||
                  (field === "barcode" && !mapping.sku)
                }
                value={mapping[field] ?? ""}
                onChange={(event) =>
                  setMapping((current) => ({
                    ...current,
                    [field]: event.target.value,
                  }))
                }
              >
                <option value="">{t("import.none")}</option>
                {headers.map((header) => (
                  <option key={header} value={header}>
                    {header}
                  </option>
                ))}
              </NativeSelect>
            ))}
          </div>
          {rows === 0 ? (
            <p role="alert" className="m-0 text-sm text-on-danger">
              {t("import.noRows")}
            </p>
          ) : null}
          <div>
            <Button
              variant="primary"
              disabled={!ready || rows === 0 || !canWrite}
              isLoading={run.isPending}
              onClick={() => run.mutate({ file, mapping })}
            >
              {t("import.run")}
            </Button>
          </div>
        </Card>
      ) : null}
      {result ? (
        <Card className="flex flex-col gap-2 p-4" role="status">
          <h2 className="m-0 text-base font-semibold">
            {t("import.done", {
              created: result.created,
              refused: result.refused,
            })}
          </h2>
          {result.created > 0 ? (
            <Link
              to="/sales/orders?status=AWAITING"
              className="text-sm underline"
            >
              {t("import.seeOrders")}
            </Link>
          ) : null}
          <ul className="m-0 list-disc pl-5 text-sm">
            {result.errors.map((error, index) => (
              <li key={index}>
                {t("import.rowRefused", {
                  row: String(error.row ?? ""),
                  reason: String(error.error ?? error.reason ?? ""),
                })}
              </li>
            ))}
          </ul>
          <RefusedRows
            failed={result.refused}
            shown={result.errors.length}
            file={result.refused_file as never}
          />
        </Card>
      ) : null}
    </div>
  );
}
