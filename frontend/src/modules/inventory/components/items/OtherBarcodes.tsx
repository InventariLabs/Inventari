import { Suspense, useRef, useState } from "react";
import { lazyPart } from "@/module-sdk";
import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import type { ProductFormContentProps } from "./ProductFormContent";

// The camera reader is a chunk of its own: see `BarcodeField`.
const ScanCodeButton = lazyPart(() =>
  import("../FieldRenderers/ScanCodeButton").then((m) => ({
    default: m.ScanCodeButton,
  })),
);

/** What the server keeps in one barcode. */
const MAX_LENGTH = 50;

type OtherBarcodesProps = Pick<
  ProductFormContentProps,
  "product" | "formData" | "fieldDefinitions" | "onChange" | "readOnly"
>;

/**
 * The further barcodes the product scans by: the same goods from another
 * supplier, or in a new package.
 *
 * A code still in the field is added when the field is left, so saving never
 * drops one that was typed and not confirmed. Asked of an existing product
 * only, where the form asks for its main code too, and never of one from the
 * shared catalogue, whose codes no organization changes.
 */
export function OtherBarcodes({
  product,
  formData,
  fieldDefinitions,
  onChange,
  readOnly = false,
}: OtherBarcodesProps) {
  const { t } = useTranslation("items");
  const [typed, setTyped] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const codes = (formData.extra_barcodes as string[] | undefined) ?? [];
  const mainCode = String(formData.barcode ?? "").trim();

  if (!product || product.shared) return null;
  if (readOnly && codes.length === 0) return null;
  if (!fieldDefinitions.some((f) => f.key === "barcode" && f.visible)) {
    return null;
  }

  const add = (raw: string) => {
    const code = raw.trim();
    if (code.length > MAX_LENGTH) return;
    setTyped("");
    if (!code || code === mainCode || codes.includes(code)) return;
    onChange("extra_barcodes", [...codes, code]);
  };

  return (
    <div className="space-y-2" data-field-key="extra_barcodes">
      {readOnly ? (
        <p className="text-xs font-medium text-on-secondary">
          {t("otherBarcodes.label")}
        </p>
      ) : (
        <>
          <div className="flex items-end gap-2">
            <Input
              ref={input}
              id="extra-barcode"
              label={t("otherBarcodes.label")}
              wrapperClassName="min-w-0 flex-1"
              value={typed}
              maxLength={MAX_LENGTH}
              autoComplete="off"
              aria-describedby="extra-barcodes-hint"
              onChange={(e) => setTyped(e.target.value)}
              onBlur={() => add(typed)}
              onKeyDown={(e) => {
                // A barcode reader ends the code with Enter, which would
                // otherwise save the form.
                if (e.key !== "Enter") return;
                e.preventDefault();
                add(typed);
              }}
            />
            <Button
              type="button"
              variant="outline"
              leftIcon={<Plus size={16} />}
              onClick={() => {
                add(typed);
                input.current?.focus();
              }}
            >
              {t("otherBarcodes.add")}
            </Button>
          </div>
          <Suspense fallback={null}>
            <ScanCodeButton label={t("otherBarcodes.scan")} onCode={add} />
          </Suspense>
        </>
      )}
      <p id="extra-barcodes-hint" className="text-xs text-on-muted">
        {t("otherBarcodes.hint")}
      </p>
      {codes.length > 0 && (
        <ul
          aria-label={t("otherBarcodes.label")}
          className="divide-y divide-border rounded-lg border border-border"
        >
          {codes.map((code) => (
            <li
              key={code}
              className="flex min-h-touch items-center justify-between gap-2 px-3"
            >
              <span className="min-w-0 break-all font-mono text-sm text-on">
                {code}
              </span>
              {!readOnly && (
                <Button
                  type="button"
                  variant="ghostDanger"
                  size="iconSm"
                  aria-label={t("otherBarcodes.remove", { code })}
                  className="shrink-0"
                  onClick={() => {
                    onChange(
                      "extra_barcodes",
                      codes.filter((other) => other !== code),
                    );
                    input.current?.focus();
                  }}
                >
                  <Trash2 size={16} />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
