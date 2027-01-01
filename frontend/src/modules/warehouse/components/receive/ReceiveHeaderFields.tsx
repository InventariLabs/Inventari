import { Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { cn } from "@/lib/utils";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { Input } from "@/components/ui/Input";
import {
  SCANNER_INPUT_ATTRIBUTE,
  SCANNER_KEEP_ATTRIBUTE,
} from "@/hooks/useScannerInput";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { SearchableCombobox } from "@/components/ui/SearchableCombobox";
import { LocationCombobox, lazyPart } from "@/module-sdk";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import type { PartnerOption } from "@/hooks/usePartnerPicker";
import type { UnconfirmedPurchaseOrder } from "@/hooks/useOpenPurchaseOrders";
import type { LocationPickerEmptyReason } from "@/modules/shared/lib/locationPickerOffer";
import {
  partnerTypesFor,
  type ReceiveSource,
} from "@/modules/warehouse/components/receive/receiveDraft";
import type { DocumentType } from "@/modules/warehouse/types";

function sourceOptions(t: (key: string) => string) {
  return [
    {
      id: "supplier",
      label: t("receive.source.supplier.label"),
      description: t("receive.source.supplier.description"),
    },
    {
      id: "return",
      label: t("receive.source.return.label"),
      description: t("receive.source.return.description"),
    },
    {
      id: "internal",
      label: t("receive.source.internal.label"),
      description: t("receive.source.internal.description"),
    },
  ];
}

/** Who the goods come from; an internal receipt names nobody. */
interface PartnerChoice {
  enabled: boolean;
  id: string;
  options: PartnerOption[];
  onSearch: (query: string) => void;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onChange: (id: string) => void;
  /** Set while the post was refused for want of a partner. */
  problem?: string;
}

/** Where the goods go. */
interface TargetChoice {
  locationId: string;
  onChange: (id: string) => void;
  /** Set while the post was refused for want of a location. */
  problem?: string;
  emptyReason: LocationPickerEmptyReason | null;
  failed: boolean;
}

/** The supplier's purchase orders, and the one the sheet is filled from. */
interface OrderChoice {
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  count: number;
  chosenId: string | null;
  chosenNumber: string | null;
  chosenLineCount: number;
  options: Array<{ id: string; number: string; lineCount: number }>;
  onChange: (id: string) => void;
  /** Draft and approval-waiting orders, not receivable yet. */
  unconfirmed: UnconfirmedPurchaseOrder[];
}

interface Props {
  source: ReceiveSource;
  /** The document that answer writes, named under the choice. */
  docType: DocumentType;
  onSourceChange: (source: ReceiveSource) => void;
  partner: PartnerChoice;
  target: TargetChoice;
  /** The number on the sender's paperwork. */
  reference: { value: string; onChange: (value: string) => void };
  orders: OrderChoice;
}

const PartnerCreateLayer = lazyPart(
  () => import("@/modules/warehouse/components/PartnerCreateLayer"),
);

// Lazy: most deliveries have no draft order behind them, so a phone downloads
// the notice only when there is one to name.
const UnconfirmedOrdersNotice = lazyPart(
  () => import("./UnconfirmedOrdersNotice"),
);

function PartnerField({
  source,
  partner,
  onCreateNew,
}: {
  source: ReceiveSource;
  partner: PartnerChoice;
  onCreateNew: (name: string) => void;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <SearchableCombobox
      id="receive-partner"
      label={t("receive.from")}
      options={partner.options}
      value={partner.id}
      onChange={partner.onChange}
      onSearchChange={partner.onSearch}
      loading={partner.loading}
      placeholder={t(
        source === "return"
          ? "receive.customerPlaceholder"
          : "receive.fromPlaceholder",
      )}
      searchPlaceholder={t(
        source === "return"
          ? "receive.searchCustomers"
          : "receive.searchPartner",
      )}
      emptyMessage={t(
        source === "return" ? "form.noCustomersFound" : "receive.noSuppliers",
      )}
      createLabel={t(
        source === "return"
          ? "form.createNewCustomer"
          : "form.createNewSupplier",
      )}
      onCreateNew={onCreateNew}
      singleLineWide
      title={t("receive.from")}
      error={partner.problem}
      required
    />
  );
}

/** Whether the supplier's only orders are not open for receiving yet. */
function showsUnconfirmedOrders(args: {
  source: ReceiveSource;
  partnerId: string;
  ordersLoading: boolean;
  chosenOrderNumber: string | null;
  unconfirmedOrders: UnconfirmedPurchaseOrder[];
}): boolean {
  return (
    args.source === "supplier" &&
    Boolean(args.partnerId) &&
    !args.ordersLoading &&
    !args.chosenOrderNumber &&
    args.unconfirmedOrders.length > 0
  );
}

export function ReceiveHeaderFields({
  source,
  docType,
  onSourceChange,
  partner,
  target,
  reference,
  orders,
}: Props) {
  const { t } = useTranslation("warehouse");
  // The form for a new partner stands under the whole row of fields, as between
  // two of them it would cut the row short.
  const [newPartnerName, setNewPartnerName] = useState<string | null>(null);
  // A phone does not list the order's lines under the fields (the receiving
  // session walks them), so the note does not point "below".
  const isPhone = useMediaQuery("(max-width: 639px)");
  // Opened from an order (a task's "Receive delivery"), the screen leads with
  // what the order expects.
  const [searchParams] = useSearchParams();
  const openedFromOrder = Boolean(searchParams.get("order"));

  const showsUnconfirmed = showsUnconfirmedOrders({
    source,
    partnerId: partner.id,
    ordersLoading: orders.loading,
    chosenOrderNumber: orders.chosenNumber,
    unconfirmedOrders: orders.unconfirmed,
  });

  const orderNote = (() => {
    // Only a supplier's delivery can be waiting on a purchase order.
    if (!partner.id || source !== "supplier") return null;
    if (orders.loading) return t("receive.orderLooking");
    if (orders.count > 1) {
      const args = { count: orders.count, number: orders.chosenNumber ?? "" };
      return isPhone
        ? t("receive.ordersAwait", args)
        : t("receive.ordersWaiting", args);
    }
    if (orders.chosenNumber) {
      const args = {
        number: orders.chosenNumber,
        count: orders.chosenLineCount,
      };
      return isPhone
        ? t("receive.orderAwaits", args)
        : t("receive.orderExpected", args);
    }
    // Only a read that answered can say that nothing is waiting: with a draft
    // to name or a failed read to retry, say neither.
    if (showsUnconfirmed || orders.error != null) return null;
    return t("receive.noOrderWaiting");
  })();

  const hasOrderBlock = Boolean(orderNote) || showsUnconfirmed;
  const noteLeads = openedFromOrder && hasOrderBlock;

  const orderNoteBlock = (
    <>
      {orderNote && (
        <div className="flex flex-wrap items-end gap-3 sm:flex-nowrap">
          <p
            className={
              orders.chosenNumber
                ? "text-sm text-success-700"
                : "text-sm text-on-secondary"
            }
          >
            {orderNote}
          </p>
          {orders.count > 1 && (
            <NativeSelect
              label={t("receive.orderSelect")}
              labelClassName="sr-only"
              wrapperClassName="w-full sm:w-64 sm:shrink-0"
              value={orders.chosenId ?? ""}
              onChange={(event) => orders.onChange(event.target.value)}
              {...{ [SCANNER_INPUT_ATTRIBUTE]: "" }}
            >
              {orders.options.map((order) => (
                <option key={order.id} value={order.id}>
                  {t("receive.orderOption", {
                    number: order.number,
                    count: order.lineCount,
                  })}
                </option>
              ))}
            </NativeSelect>
          )}
        </div>
      )}
      {showsUnconfirmed && (
        <Suspense fallback={null}>
          <UnconfirmedOrdersNotice orders={orders.unconfirmed} />
        </Suspense>
      )}
    </>
  );

  return (
    <div
      className={cn(
        "space-y-4",
        // Under the order's note, a phone held sideways has no height to spare.
        noteLeads && "sm:[@media(max-height:500px)]:space-y-2",
      )}
    >
      {noteLeads && orderNoteBlock}
      <ChoiceGroup
        label={t("receive.source.label")}
        options={sourceOptions(t)}
        value={source}
        onChange={(id) => onSourceChange(id as ReceiveSource)}
        // A phone draws the three answers in one column, as the issue screen's
        // purpose choice does.
        layout={isPhone ? "grid2" : "grid"}
        outcome={t("receive.documentNote", { type: t(`types.${docType}`) })}
        required
      />
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {partner.enabled && source !== "internal" && (
          <PartnerField
            source={source}
            partner={partner}
            onCreateNew={setNewPartnerName}
          />
        )}
        <LocationCombobox
          id="receive-target-warehouse"
          creatable
          label={t("receive.toWarehouse")}
          scope={{ purpose: "stock" }}
          value={target.locationId}
          onChange={target.onChange}
          error={target.problem}
          placeholder={t("receive.warehousePlaceholder")}
          searchPlaceholder={t("receive.searchWarehouse")}
          emptyMessage={
            target.emptyReason === "nothing-to-offer"
              ? t("form.noOfferableLocations")
              : t("receive.noWarehouses")
          }
          title={t("receive.toWarehouse")}
          required
        />
        {source !== "internal" && (
          <Input
            label={t(
              source === "return"
                ? "receive.customerDocument"
                : "receive.supplierDocument",
            )}
            placeholder={t(
              source === "return"
                ? "receive.customerDocumentHint"
                : "receive.supplierDocumentHint",
            )}
            value={reference.value}
            onChange={(event) => reference.onChange(event.target.value)}
            wrapperClassName="sm:col-span-2 lg:col-span-2"
            {...{ [SCANNER_KEEP_ATTRIBUTE]: "" }}
          />
        )}
      </div>

      {newPartnerName !== null && (
        <Suspense fallback={null}>
          <PartnerCreateLayer
            initialName={newPartnerName}
            roleTypes={partnerTypesFor(source)}
            onAccepted={partner.onChange}
            onClose={() => setNewPartnerName(null)}
            returnFocusId="receive-partner"
          />
        </Suspense>
      )}

      {partner.error != null && (
        <InlineQueryError error={partner.error} onRetry={partner.onRetry} />
      )}
      {!noteLeads && orderNoteBlock}
      {orders.error != null && (
        <InlineQueryError error={orders.error} onRetry={orders.onRetry} />
      )}
      {target.failed && (
        <p role="alert" className="text-sm text-on-warning">
          {t("receive.warehouseFailed")}
        </p>
      )}
    </div>
  );
}
