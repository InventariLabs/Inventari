import { Suspense, useId, useState } from "react";
import { lazyPart } from "@/module-sdk";
import { Barcode } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { useGenerateProductCode } from "@/modules/inventory/hooks/useItemMutations";
import type { FieldDefinition } from "@/types";
import { DefaultInputField } from "./DefaultInputField";

// The camera reader is a two-library chunk; loaded lazily, it stays out of the first
// load of every screen with this field, the product list included.
const ScanCodeButton = lazyPart(() =>
  import("./ScanCodeButton").then((m) => ({ default: m.ScanCodeButton })),
);

const INTERNAL_CODE = /^20\d{11}$/;

interface BarcodeFieldProps {
  id?: string;
  field: FieldDefinition;
  value: unknown;
  error?: string;
  onChange: (value: unknown) => void;
}

/**
 * The product code: scanned by the camera or, for a product without one, generated as
 * an internal EAN-13 the label then prints. Generating is offered only while the field
 * is empty: replacing a code would strand the labels already on shelves.
 */
export function BarcodeField({
  id,
  field,
  value,
  error,
  onChange,
}: BarcodeFieldProps) {
  const { t } = useTranslation("items");
  const generate = useGenerateProductCode();
  const hintId = useId();
  const code = String(value ?? "").trim();
  const empty = code === "";
  // An EAN-13 starting with 20 is GS1's range for a company's own goods. A typed code
  // can be in it too (another company's), so its sentence names no owner.
  const internal = INTERNAL_CODE.test(code);
  const hint = empty ? "button" : internal ? "code" : null;
  // The hint's place is kept while the form is open: the first keystroke of a typed
  // code would otherwise pull up everything below the field.
  const [hintPlaceKept, keepHintPlace] = useState(hint !== null);
  if (hint !== null && !hintPlaceKept) keepHintPlace(true);

  return (
    <div>
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <DefaultInputField
            id={id}
            field={field}
            value={value}
            error={error}
            describedBy={hint ? hintId : undefined}
            onChange={onChange}
          />
        </div>
        {empty && (
          <Button
            type="button"
            variant="outline"
            leftIcon={<Barcode size={16} />}
            isLoading={generate.isPending}
            onClick={() =>
              generate.mutate(undefined, {
                onSuccess: (generated) => onChange(generated),
              })
            }
          >
            {t("fields.generateCode")}
          </Button>
        )}
      </div>
      {/* The code printed on the product is read, not retyped. */}
      <div className="mt-2">
        <Suspense fallback={null}>
          <ScanCodeButton label={t("fields.scanCode")} onCode={onChange} />
        </Suspense>
      </div>
      {hintPlaceKept && (
        // Both sentences share one cell, sized by the longer one, so swapping moves
        // nothing; the invisible one is also out of the accessibility tree.
        <div className="grid text-xs text-on-muted mt-1.5">
          {(
            [
              ["button", t("fields.generateCodeHint")],
              ["code", t("fields.internalCodeHint")],
            ] as const
          ).map(([which, sentence]) => (
            <p
              key={which}
              id={hint === which ? hintId : undefined}
              className={cn(
                "col-start-1 row-start-1",
                hint !== which && "invisible",
              )}
            >
              {sentence}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
