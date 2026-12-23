import { forwardRef, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Camera, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  Sheet,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { cn } from "@/lib/utils";
import { useScannerInput } from "@/hooks/useScannerInput";
import { unitLabel } from "@/lib/i18nHelpers";
import { StickyActionBar } from "@/modules/warehouse/components/actions/StickyActionBar";
import { formatDateNumeric, formatQuantityValue } from "@/utils/formatters";
import { ReceiveCamera } from "./ReceiveCamera";
import { ReceiveScanField } from "./ReceiveScanField";
import { isTakenIn, typedAmount, type ReceiveDraftLine } from "./receiveDraft";
import { useGoodsAnswer } from "./ScannedGoodsAnswer";
import { useScannedGoods, type PhoneGoods } from "./useScannedGoods";

/** Two labels side by side stay on one line down to the narrowest phone. */
const BAR_BUTTON = "gap-2 px-2 [&>svg]:shrink-0 max-[359px]:text-sm";

/** The phone's one door into the receiving session. */
export interface PhoneDoor {
  starting: boolean;
  onStart: () => void;
}

interface Props {
  door: PhoneDoor;
  /** The counting session stands over this screen and takes the scans. */
  counting: boolean;
  /** A waiting order is chosen: the delivery has lines to walk. */
  hasOrder: boolean;
  ordersLoading: boolean;
  goods: PhoneGoods;
  /** What stops the start: a missing field, or the save the server refused. */
  error: string | null;
  /** The delivery itself: who it is from and where it goes. */
  children: ReactNode;
}

/** The lot and the date of a row, as far as they are known. */
function lotCaption(
  t: (key: string, values?: Record<string, unknown>) => string,
  line: ReceiveDraftLine,
): string {
  return [
    line.batchNumber && t("receive.phone.lot", { lot: line.batchNumber }),
    line.expiryDate &&
      t("receive.phone.expires", { date: formatDateNumeric(line.expiryDate) }),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What was taken in so far; a tap on a row opens it for correcting. */
const PhoneGoodsList = forwardRef<
  HTMLDivElement,
  {
    lines: ReceiveDraftLine[];
    onEdit: (key: string) => void;
    onRemove: (key: string) => void;
    onTypeName: () => void;
  }
>(function PhoneGoodsList({ lines, onEdit, onRemove, onTypeName }, ref) {
  const { t } = useTranslation("warehouse");
  return (
    <Card ref={ref} className="scroll-mt-20 px-4 py-1">
      <ul
        aria-label={t("receive.linesTitle")}
        className="divide-y divide-border"
      >
        {lines.map((line) => {
          const amount = typedAmount(line.quantity) || 0;
          const caption = lotCaption(t, line);
          return (
            <li key={line.key} className="flex items-center gap-1 py-1.5">
              <Button
                type="button"
                variant="ghost"
                size="row"
                className="-ml-2 min-w-0 flex-1 justify-between gap-3 rounded-lg px-2 py-1.5 text-left"
                onClick={() => onEdit(line.key)}
              >
                <span className="min-w-0">
                  <span className="block whitespace-normal font-semibold text-on [overflow-wrap:anywhere]">
                    {line.name}
                  </span>
                  {caption && (
                    <span className="block whitespace-normal text-sm font-normal text-on-secondary [overflow-wrap:anywhere]">
                      {caption}
                    </span>
                  )}
                </span>
                <span
                  className={
                    amount > 0
                      ? "shrink-0 font-semibold tabular-nums text-on"
                      : "shrink-0 font-semibold tabular-nums text-on-warning"
                  }
                >
                  {formatQuantityValue(amount)} {unitLabel(t, line.uomSymbol)}
                </span>
              </Button>
              <Button
                type="button"
                variant="ghostDanger"
                size="icon"
                className="-mr-2 shrink-0"
                aria-label={t("receive.removeLine", { product: line.name })}
                title={t("receive.removeLine", { product: line.name })}
                onClick={() => onRemove(line.key)}
              >
                <Trash2 size={16} aria-hidden="true" />
              </Button>
            </li>
          );
        })}
        {/* The bar gives its place to the receiving button once goods are
            listed; the next pack without a code is still added by name. */}
        <li className="py-1">
          <TypeNameButton
            variant="ghost"
            className="w-full"
            onClick={onTypeName}
          />
        </li>
      </ul>
    </Card>
  );
});

function TypeNameButton({
  variant,
  className,
  onClick,
}: {
  variant: "ghost" | "outline";
  className?: string;
  onClick: () => void;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <Button
      type="button"
      variant={variant}
      size="lg"
      className={cn(BAR_BUTTON, className)}
      leftIcon={<Search size={20} />}
      onClick={onClick}
    >
      {t("receive.phone.typeName")}
    </Button>
  );
}

/**
 * Receiving on a phone, up to the counting: the goods are scanned or named in
 * any order with the delivery's own fields, the bar at the bottom keeps the
 * camera in reach, and what was taken in stands above the form.
 *
 * The goods are then counted one at a time on the session a receipt document
 * opens — the count and the suggested location live there. A waiting order
 * already lists its goods, so the rows it brought are not repeated here; what
 * a supplier brought beside the order, or with no order at all, is.
 */
export function ReceivePhoneStart({
  door,
  counting,
  hasOrder,
  ordersLoading,
  goods,
  error,
  children,
}: Props) {
  const { t } = useTranslation("warehouse");
  const [open, setOpen] = useState<"camera" | "name" | null>(null);
  const scanned = useScannedGoods(goods);
  const { answer, clear } = scanned;
  const close = () => {
    setOpen(null);
    scanned.close();
  };
  const inCamera = open === "camera";
  const { body, actions } = useGoodsAnswer({
    scanned,
    goods,
    inCamera,
    onDone: close,
  });
  // A hardware scanner needs no button pressed first; the field a name is
  // typed into takes its codes itself.
  useScannerInput(scanned.read, { enabled: open !== "name" && !counting });
  // Leaving the camera shows what it read, wherever the form was scrolled to.
  const listRef = useRef<HTMLDivElement>(null);
  const cameToRead = useRef(false);
  useEffect(() => {
    if (!inCamera && cameToRead.current)
      listRef.current?.scrollIntoView({ block: "start" });
    cameToRead.current = inCamera;
  }, [inCamera]);

  const listed = goods.lines.filter(isTakenIn);
  const scanButton = (variant: "default" | "outline") => (
    <Button
      // The same button in both bars: the camera gives the focus back to it.
      key="scan"
      type="button"
      variant={variant}
      size="lg"
      className={BAR_BUTTON}
      leftIcon={<Camera size={20} />}
      onClick={() => {
        clear();
        setOpen("camera");
      }}
    >
      {t("scan.open")}
    </Button>
  );
  const typeName = () => {
    clear();
    setOpen("name");
  };
  const progress =
    listed.length > 0
      ? t("receive.phone.products", { count: listed.length })
      : t("receive.phone.scannerTitle");

  return (
    <>
      {listed.length > 0 && (
        <PhoneGoodsList
          ref={listRef}
          lines={listed}
          onEdit={scanned.edit}
          onRemove={goods.onRemove}
          onTypeName={typeName}
        />
      )}

      {children}

      {hasOrder && (
        <Card className="space-y-2 p-4 text-sm text-on-secondary">
          <p>{t("receive.phone.hint")}</p>
          <p>{t("receive.phone.extra")}</p>
          {listed.length === 0 && (
            <TypeNameButton
              variant="outline"
              className="w-full"
              onClick={typeName}
            />
          )}
        </Card>
      )}

      <StickyActionBar className="gap-2 p-2">
        {error && (
          <p role="alert" className="w-full text-sm text-on-danger">
            {error}
          </p>
        )}
        <div
          className={cn(
            "flex w-full gap-2 [&>*]:min-w-0",
            // The receiving button counts the goods, and its words are longer.
            goods.lines.length > 0
              ? "[&>*]:flex-auto"
              : "[&>*]:flex-1 max-[359px]:[&>*]:flex-auto",
          )}
        >
          {goods.lines.length > 0 ? (
            <>
              {scanButton("outline")}
              <Button
                type="button"
                size="lg"
                className={BAR_BUTTON}
                // While the supplier's orders are read, the goods of one of
                // them may still be on their way onto the sheet, as is the
                // product of a code still being looked up.
                disabled={(ordersLoading && !hasOrder) || scanned.searching}
                isLoading={door.starting}
                onClick={door.onStart}
              >
                {door.starting
                  ? t("receive.phone.starting")
                  : t("receive.phone.receiveLines", {
                      count: goods.lines.length,
                    })}
              </Button>
            </>
          ) : (
            <>
              <TypeNameButton variant="outline" onClick={typeName} />
              {scanButton("default")}
            </>
          )}
        </div>
      </StickyActionBar>

      {inCamera && (
        <ReceiveCamera
          onCode={scanned.read}
          onClose={close}
          status={scanned.searching ? t("receive.scanSearching") : progress}
          actions={actions}
        >
          {body}
        </ReceiveCamera>
      )}
      {!inCamera && (open === "name" || answer) && (
        <Sheet
          open
          onClose={close}
          aria-label={
            open === "name"
              ? t("receive.phone.typeName")
              : t("receive.phone.scannerTitle")
          }
        >
          <SheetHeader
            title={
              open === "name"
                ? t("receive.phone.typeName")
                : t("receive.phone.scannerTitle")
            }
            onClose={close}
          />
          <SheetBody className="space-y-4 p-5">
            {open === "name" && (
              <ReceiveScanField
                ref={goods.scanRef}
                focusOnOpen
                disabled={false}
                onSelect={scanned.select}
                onCarton={scanned.takeCarton}
              />
            )}
            {body}
          </SheetBody>
          {actions && <SheetFooter>{actions}</SheetFooter>}
        </Sheet>
      )}
    </>
  );
}
