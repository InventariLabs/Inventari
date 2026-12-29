import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { DiscardDraftDialog } from "@/components/ui/DiscardDraftDialog";
import { FormSheetFooter } from "@/components/ui/FormSheetFooter";
import { ProductCombobox } from "@/components/ui/ProductCombobox";
import { QuantityInput } from "@/components/ui/QuantityInput";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { Textarea } from "@/components/ui/Textarea";
import { useDiscardGuard } from "@/hooks/useDiscardGuard";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { todayIso } from "@/utils/formatters";
import {
  requestsApi,
  type RequestableProduct,
} from "@/modules/warehouse/api/requests";
import { useCreateRequest } from "@/modules/warehouse/hooks/useRequests";

interface AskedLine {
  product: RequestableProduct;
  quantity: string;
  /** A send has found this line, so an empty quantity on it is an error. */
  sendTried?: boolean;
}

/** One product asked for: how much, beside what there is of it. */
function AskedLineRow({
  line,
  onChange,
  onRemove,
}: {
  line: AskedLine;
  onChange: (quantity: string) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation("warehouse");
  const { product, quantity, sendTried } = line;
  const wanted = Number(quantity);
  const short = wanted > Number(product.on_hand);
  // The row appears once a product is picked: its quantity is typed next.
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    row.current?.querySelector("input")?.focus();
  }, []);
  return (
    <li ref={row} className="space-y-1 rounded-lg border border-border p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="row-name text-sm font-medium text-on">{product.name}</p>
          <p className="text-xs text-on-secondary">
            {t("requests.onHand", {
              quantity: formatQuantityLocalized(
                t,
                product.on_hand,
                product.uom_symbol,
              ),
            })}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("requests.removeLine", { name: product.name })}
          onClick={onRemove}
        >
          <Trash2 size={16} />
        </Button>
      </div>
      <QuantityInput
        label={t("requests.quantity")}
        uomSymbol={product.uom_symbol}
        value={quantity}
        error={
          sendTried && !(wanted > 0)
            ? t("requests.quantityRequired")
            : undefined
        }
        onChange={(e) => onChange(e.target.value)}
      />
      {short && (
        <p className="text-xs text-on-warning">
          {t("requests.moreThanOnHand")}
        </p>
      )}
    </li>
  );
}

/** What is wanted, what for and by when. */
export function RequestSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(["warehouse", "common"]);
  const [lines, setLines] = useState<AskedLine[]>([]);
  const [purpose, setPurpose] = useState("");
  const [neededBy, setNeededBy] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const create = useCreateRequest();
  const title = t("requests.ask");
  const discard = useDiscardGuard(
    lines.length > 0 || purpose !== "" || neededBy !== "",
    onClose,
    title,
  );

  const add = (product: RequestableProduct) => {
    setLines((current) =>
      current.some(
        (line) =>
          line.product.product_template_id === product.product_template_id,
      )
        ? current
        : [...current, { product, quantity: "" }],
    );
  };

  const send = () => {
    setSubmitted(true);
    setLines((current) =>
      current.map((line) => ({ ...line, sendTried: true })),
    );
    if (!lines.length || lines.some((line) => !(Number(line.quantity) > 0)))
      return;
    create.mutate(
      {
        lines: lines.map(({ product, quantity }) => ({
          product_template_id: product.product_template_id,
          quantity,
        })),
        purpose: purpose.trim() || null,
        needed_by: neededBy || null,
      },
      {
        onSuccess: () => {
          toast.success(t("requests.sent"));
          onClose();
        },
      },
    );
  };

  return (
    <Sheet open onClose={discard.requestClose} aria-label={title} maxWidth="lg">
      <SheetHeader title={title} onClose={discard.requestClose} />
      <SheetBody className="space-y-4 p-5">
        <ProductCombobox
          focusOnMount
          label={t("requests.product")}
          placeholder={t("requests.productSearch")}
          value={null}
          onSelect={add}
          search={requestsApi.products}
          renderOptionMeta={(product) => (
            <span className="text-xs text-on-secondary">
              {t("requests.onHand", {
                quantity: formatQuantityLocalized(
                  t,
                  product.on_hand,
                  product.uom_symbol,
                ),
              })}
            </span>
          )}
          error={
            submitted && !lines.length
              ? t("requests.productRequired")
              : undefined
          }
        />
        {lines.length > 0 && (
          <ul className="space-y-2">
            {lines.map((line) => {
              const id = line.product.product_template_id;
              return (
                <AskedLineRow
                  key={id}
                  line={line}
                  onChange={(quantity) =>
                    setLines((current) =>
                      current.map((other) =>
                        other.product.product_template_id === id
                          ? { ...other, quantity }
                          : other,
                      ),
                    )
                  }
                  onRemove={() =>
                    setLines((current) =>
                      current.filter(
                        (other) => other.product.product_template_id !== id,
                      ),
                    )
                  }
                />
              );
            })}
          </ul>
        )}
        <Textarea
          label={t("requests.purpose")}
          rows={2}
          maxLength={2000}
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
        />
        <DateInput
          label={t("requests.neededBy")}
          value={neededBy}
          min={todayIso()}
          onChange={setNeededBy}
        />
      </SheetBody>
      <FormSheetFooter
        isPending={create.isPending}
        lineCount={0}
        cancelText={t("common:actions.cancel")}
        submitText={t("requests.send")}
        onCancel={discard.requestClose}
        onSubmit={send}
      />
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}
