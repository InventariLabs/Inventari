import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { FIELD_LABEL_CLASS } from "@/module-sdk";
import { useCanWrite } from "@/hooks/useCanWrite";
import { createProductTemplate } from "@/lib/api/productTemplateOptions";
import { unitLabel } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import {
  PRODUCT_NAME_MAX_LENGTH,
  QuickCreateUnitField,
  useProductQuickCreate,
} from "@/modules/shared/components/ProductQuickCreateSearch";
import { LineQuantityStepper } from "@/modules/warehouse/components/LineQuantityStepper";
import type { ScannedProduct } from "./findScannedProduct";
import { LotUnclearNote } from "./LotUnclearNote";
import { ReceiveScanField } from "./ReceiveScanField";
import { typedAmount, type ReceiveDraftLine } from "./receiveDraft";
import type { PhoneGoods, GoodsScanning } from "./useScannedGoods";

const NEW_PRODUCT_FORM = "receive-new-product";
/** The barcode column's length; a longer code finds nothing kept there. */
const BARCODE_MAX_LENGTH = 50;

function AnswerHeading({
  warning = false,
  title,
  note,
}: {
  warning?: boolean;
  title: string;
  note?: ReactNode;
}) {
  const Icon = warning ? TriangleAlert : Check;
  return (
    <div role="status" className="flex items-center gap-3">
      <span
        aria-hidden="true"
        className={
          warning
            ? "flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-on-warning"
            : "flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-success-100 text-on-success"
        }
      >
        <Icon size={18} />
      </span>
      <div className="min-w-0">
        <p className="font-semibold text-on [overflow-wrap:anywhere]">
          {title}
        </p>
        {note && (
          <p className="text-sm text-on-secondary [overflow-wrap:anywhere]">
            {note}
          </p>
        )}
      </div>
    </div>
  );
}

/** The lot and the date side by side, as the pack carries them. */
function LotFields({
  batchNumber,
  expiryDate,
  onChange,
}: {
  batchNumber: string;
  expiryDate: string;
  onChange: (patch: { batchNumber?: string; expiryDate?: string }) => void;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <div className="field-row grid grid-cols-2 gap-2">
      <Input
        label={t("receive.lot")}
        value={batchNumber}
        maxLength={100}
        onChange={(event) => onChange({ batchNumber: event.target.value })}
      />
      <DateInput
        label={t("receive.expiry")}
        value={expiryDate}
        onChange={(next) => onChange({ expiryDate: next })}
      />
    </div>
  );
}

function LineAnswer({
  line,
  added,
  onUpdate,
}: {
  line: ReceiveDraftLine;
  /** Whether this scan put the row there; null when it was opened to correct. */
  added: boolean | null;
  onUpdate: PhoneGoods["onUpdate"];
}) {
  const { t } = useTranslation("warehouse");
  const amount = typedAmount(line.quantity) || 0;
  const note = added
    ? t("receive.phone.added")
    : t("receive.phone.alreadyListed");
  return (
    <div className="space-y-3">
      <AnswerHeading
        title={line.name}
        warning={amount <= 0}
        note={
          amount <= 0
            ? t("receive.phone.countMissing")
            : added === null
              ? undefined
              : note
        }
      />
      <div>
        <p className={cn(FIELD_LABEL_CLASS, "mb-1.5")}>
          {t("receive.phone.howMany")}
        </p>
        <LineQuantityStepper
          value={amount}
          min={0}
          uomId={line.uomId}
          label={t("receive.quantityLabel", { product: line.name })}
          unit={unitLabel(t, line.uomSymbol)}
          onChange={(next) =>
            onUpdate(line.key, { quantity: String(next ?? 0) })
          }
        />
      </div>
      <LotUnclearNote line={line} />
      <LotFields
        batchNumber={line.batchNumber}
        expiryDate={line.expiryDate}
        onChange={(patch) => onUpdate(line.key, patch)}
      />
    </div>
  );
}

/** A code nobody knows becomes a product here, saved with that code. */
function NewProductForm({
  found,
  goods,
  onCreating,
}: {
  found: ScannedProduct;
  goods: GoodsScanning;
  onCreating: (creating: boolean) => void;
}) {
  const { t } = useTranslation("warehouse");
  const [name, setName] = useState("");
  const [nameMissing, setNameMissing] = useState(false);
  const [lot, setLot] = useState({
    batchNumber: found.lot?.batchNumber ?? "",
    expiryDate: found.lot?.expiryDate ?? "",
  });
  const { units, uomId, pickUom, creating, create } = useProductQuickCreate({
    createProduct: (typed, unit) =>
      createProductTemplate(
        typed,
        unit,
        found.code.length <= BARCODE_MAX_LENGTH
          ? { barcode: found.code }
          : undefined,
      ),
    defaultUomSymbol: "pcs",
    onSelect: (product, unit) =>
      goods.select(
        {
          ...product,
          uom_id: unit.id,
          uom_symbol: unit.symbol,
          is_stub: false,
        },
        lot.batchNumber || lot.expiryDate || found.lot
          ? {
              ...lot,
              unclear: found.lot?.unclear && !lot.batchNumber,
            }
          : undefined,
      ),
  });
  useEffect(() => onCreating(creating), [creating, onCreating]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const typed = name.trim();
    setNameMissing(!typed);
    void create(typed);
  };

  return (
    <form id={NEW_PRODUCT_FORM} className="space-y-3" onSubmit={submit}>
      <Input
        label={t("receive.phone.productName")}
        placeholder={t("receive.phone.typeName")}
        value={name}
        maxLength={PRODUCT_NAME_MAX_LENGTH}
        autoComplete="off"
        error={nameMissing ? t("receive.phone.nameMissing") : undefined}
        onChange={(event) => {
          setName(event.target.value);
          setNameMissing(false);
          goods.onNaming(event.target.value.trim() !== "");
        }}
      />
      <QuickCreateUnitField
        units={units}
        uomId={uomId}
        onChange={pickUom}
        testId={NEW_PRODUCT_FORM}
      />
      {found.lot?.unclear && !lot.batchNumber && (
        <p className="text-sm text-on-warning">{t("receive.lotUnclear")}</p>
      )}
      <LotFields
        {...lot}
        onChange={(patch) => setLot((held) => ({ ...held, ...patch }))}
      />
    </form>
  );
}

/**
 * What the phone says about the goods in hand — over the open camera, or in a
 * sheet of its own when a name was typed or a row of the list was tapped.
 * `body` is what may scroll, `actions` what stays in reach under it.
 */
export function useGoodsAnswer({
  scanned,
  goods,
  inCamera,
  onDone,
}: {
  scanned: GoodsScanning;
  goods: PhoneGoods;
  inCamera: boolean;
  onDone: () => void;
}): { body: ReactNode; actions: ReactNode } {
  const { t } = useTranslation("warehouse");
  const canCreate = useCanWrite("items");
  const [creating, setCreating] = useState(false);
  const { answer } = scanned;
  if (!answer) return { body: null, actions: null };

  const done = (
    <Button size="lg" onClick={onDone}>
      {t("receive.phone.done")}
    </Button>
  );
  const skip = (
    <Button variant="outline" size="lg" onClick={scanned.skip}>
      {t("receive.phone.skip")}
    </Button>
  );
  const row = (buttons: ReactNode, note?: string) => (
    <div className="space-y-2">
      <div className="flex gap-2 [&>*]:min-w-0 [&>*]:flex-1 max-[359px]:[&>*]:px-2 max-[359px]:[&>*]:text-sm">
        {buttons}
      </div>
      {note && inCamera && (
        <p className="text-center text-sm text-on-secondary">{note}</p>
      )}
    </div>
  );

  switch (answer.kind) {
    case "line":
      return {
        body: (
          <LineAnswer
            // The next row's fields are not the last one's.
            key={answer.line.key}
            line={answer.line}
            added={answer.added}
            onUpdate={goods.onUpdate}
          />
        ),
        actions: row(
          <>
            <Button
              variant="ghostDanger"
              size="lg"
              aria-label={t("receive.removeLine", {
                product: answer.line.name,
              })}
              onClick={() => goods.onRemove(answer.line.key)}
            >
              {t("receive.remove")}
            </Button>
            {done}
          </>,
          t("receive.phone.scanNext"),
        ),
      };
    case "onOrder":
      return {
        body: (
          <AnswerHeading
            title={answer.name}
            note={t("receive.phone.onOrder", { product: answer.name })}
          />
        ),
        actions: row(done, t("receive.phone.scanNext")),
      };
    case "carton":
      return {
        body: (
          <div className="space-y-3">
            <AnswerHeading
              warning
              title={t("receive.phone.unknownCode", { code: answer.code })}
              note={t("receive.cartonCode", { code: answer.code })}
            />
            {/* The sheet a name is typed in has this field already. */}
            {inCamera && (
              <ReceiveScanField
                disabled={false}
                onSelect={scanned.select}
                onCarton={scanned.takeCarton}
              />
            )}
          </div>
        ),
        actions: row(skip),
      };
    case "unknown": {
      const { found } = answer;
      return {
        body: (
          <div className="space-y-3">
            <AnswerHeading
              warning
              title={t("receive.phone.unknownTitle")}
              note={t("receive.phone.unknownCode", { code: found.code })}
            />
            {canCreate && (
              <NewProductForm
                // Two packs of one product share the code and not the lot.
                key={JSON.stringify([
                  found.code,
                  found.lot?.batchNumber,
                  found.lot?.expiryDate,
                ])}
                found={found}
                goods={scanned}
                onCreating={setCreating}
              />
            )}
          </div>
        ),
        actions: row(
          <>
            {skip}
            {canCreate && (
              <Button
                type="submit"
                form={NEW_PRODUCT_FORM}
                size="lg"
                isLoading={creating}
              >
                {t("receive.phone.addProduct")}
              </Button>
            )}
          </>,
          canCreate && (found.lot?.batchNumber || found.lot?.expiryDate)
            ? t("receive.phone.lotFromCode")
            : undefined,
        ),
      };
    }
  }
}
