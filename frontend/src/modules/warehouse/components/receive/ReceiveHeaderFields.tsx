import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { Input } from "@/components/ui/Input";
import {
  SCANNER_INPUT_ATTRIBUTE,
  SCANNER_KEEP_ATTRIBUTE,
} from "@/hooks/useScannerInput";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { SearchableCombobox } from "@/components/ui/SearchableCombobox";
import { LocationCombobox } from "@/module-sdk";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import type { PartnerOption } from "@/hooks/usePartnerPicker";
import type { UnconfirmedPurchaseOrder } from "@/hooks/useOpenPurchaseOrders";
import type { LocationPickerEmptyReason } from "@/modules/shared/lib/locationPickerOffer";
import {
  partnerTypesFor,
  type ReceiveSource,
} from "@/modules/warehouse/components/receive/receiveDraft";
import type { DocumentType } from "@/modules/warehouse/types";

/** The three answers to where the goods come from, each saying what it means. */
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

interface Props {
  /** Who the goods come from: an internal receipt names no partner. */
  source: ReceiveSource;
  /** The document that answer writes, named under the choice. */
  docType: DocumentType;
  onSourceChange: (source: ReceiveSource) => void;
  partnersEnabled: boolean;
  partnerId: string;
  partnerOptions: PartnerOption[];
  onPartnerSearch: (query: string) => void;
  partnersLoading: boolean;
  partnersError: unknown;
  onRetryPartners: () => void;
  onPartnerChange: (id: string) => void;
  /** Set while the post was refused for want of a partner. */
  partnerError?: string;

  targetLocationId: string;
  onTargetChange: (id: string) => void;
  /** Set while the post was refused for want of a location. */
  targetError?: string;
  locationsEmptyReason: LocationPickerEmptyReason | null;
  locationsFailed: boolean;

  externalReference: string;
  onExternalReferenceChange: (value: string) => void;

  ordersLoading: boolean;
  ordersError: unknown;
  onRetryOrders: () => void;
  orderCount: number;
  chosenOrderId: string | null;
  chosenOrderNumber: string | null;
  chosenLineCount: number;
  orderOptions: Array<{ id: string; number: string; lineCount: number }>;
  onOrderChange: (id: string) => void;

  /** The supplier's draft and approval-waiting orders, not receivable yet. */
  unconfirmedOrders: UnconfirmedPurchaseOrder[];
}

const PartnerCreateLayer = lazy(
  () => import("@/modules/warehouse/components/PartnerCreateLayer"),
);

// Most deliveries have no draft order behind them, so the phone downloads the
// notice and its confirmation only when there is one to name.
const UnconfirmedOrdersNotice = lazy(() => import("./UnconfirmedOrdersNotice"));

/** Who the goods come from, with the way to ask for one that is not there yet. */
function PartnerField({
  source,
  partnerId,
  partnerOptions,
  onPartnerSearch,
  partnersLoading,
  onPartnerChange,
  partnerError,
  onCreateNew,
}: Pick<
  Props,
  | "source"
  | "partnerId"
  | "partnerOptions"
  | "onPartnerSearch"
  | "partnersLoading"
  | "onPartnerChange"
  | "partnerError"
> & { onCreateNew: (name: string) => void }) {
  const { t } = useTranslation("warehouse");
  return (
    <SearchableCombobox
      id="receive-partner"
      label={t("receive.from")}
      options={partnerOptions}
      value={partnerId}
      onChange={onPartnerChange}
      onSearchChange={onPartnerSearch}
      loading={partnersLoading}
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
      error={partnerError}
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

/** Where the goods come from and where they go, with the order note. */
export function ReceiveHeaderFields({
  source,
  docType,
  onSourceChange,
  partnersEnabled,
  partnerId,
  partnerOptions,
  onPartnerSearch,
  partnersLoading,
  partnersError,
  onRetryPartners,
  onPartnerChange,
  partnerError,
  targetLocationId,
  onTargetChange,
  targetError,
  locationsEmptyReason,
  locationsFailed,
  externalReference,
  onExternalReferenceChange,
  ordersLoading,
  ordersError,
  onRetryOrders,
  orderCount,
  chosenOrderId,
  chosenOrderNumber,
  chosenLineCount,
  orderOptions,
  onOrderChange,
  unconfirmedOrders,
}: Props) {
  const { t } = useTranslation("warehouse");
  // The form for a partner who does not exist yet stands under the whole row
  // of fields, not inside it: between two of them it cut the row short.
  const [newPartnerName, setNewPartnerName] = useState<string | null>(null);
  // A phone does not list the order's lines under the fields: the receiving
  // session walks them, so the note does not point "below".
  const isPhone = useMediaQuery("(max-width: 639px)");
  // Opened from an order (a task's "Receive delivery"): what the order expects
  // leads the screen, because the reader came for that delivery.
  const [searchParams] = useSearchParams();
  const openedFromOrder = Boolean(searchParams.get("order"));

  const showsUnconfirmed = showsUnconfirmedOrders({
    source,
    partnerId,
    ordersLoading,
    chosenOrderNumber,
    unconfirmedOrders,
  });

  const orderNote = (() => {
    // Only a supplier's delivery can be waiting on a purchase order.
    if (!partnerId || source !== "supplier") return null;
    if (ordersLoading) return t("receive.orderLooking");
    if (orderCount > 1) {
      const args = { count: orderCount, number: chosenOrderNumber ?? "" };
      return isPhone
        ? t("receive.ordersAwait", args)
        : t("receive.ordersWaiting", args);
    }
    if (chosenOrderNumber) {
      const args = { number: chosenOrderNumber, count: chosenLineCount };
      return isPhone
        ? t("receive.orderAwaits", args)
        : t("receive.orderExpected", args);
    }
    // Not a draft to name, and not a failed read to retry beside it: only a
    // read that answered can say that nothing is waiting.
    if (showsUnconfirmed || ordersError != null) return null;
    return t("receive.noOrderWaiting");
  })();

  const hasOrderBlock = Boolean(orderNote) || showsUnconfirmed;

  const orderNoteBlock = (
    <>
      {orderNote && (
        <div className="flex flex-wrap items-end gap-3">
          <p
            className={
              chosenOrderNumber
                ? "text-sm text-success-700"
                : "text-sm text-on-secondary"
            }
          >
            {orderNote}
          </p>
          {orderCount > 1 && (
            <NativeSelect
              label={t("receive.orderSelect")}
              labelClassName="sr-only"
              wrapperClassName="w-full sm:w-64"
              value={chosenOrderId ?? ""}
              onChange={(event) => onOrderChange(event.target.value)}
              {...{ [SCANNER_INPUT_ATTRIBUTE]: "" }}
            >
              {orderOptions.map((order) => (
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
          <UnconfirmedOrdersNotice orders={unconfirmedOrders} />
        </Suspense>
      )}
    </>
  );

  return (
    <div className="space-y-4">
      {openedFromOrder && hasOrderBlock && orderNoteBlock}
      <ChoiceGroup
        label={t("receive.source.label")}
        options={sourceOptions(t)}
        value={source}
        onChange={(id) => onSourceChange(id as ReceiveSource)}
        // A phone draws the three answers in one column, as the issue
        // screen's purpose choice does.
        layout={isPhone ? "grid2" : "grid"}
        required
      />
      <p className="text-xs text-on-muted">
        {t("receive.documentNote", { type: t(`types.${docType}`) })}
      </p>
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {partnersEnabled && source !== "internal" && (
          <PartnerField
            source={source}
            partnerId={partnerId}
            partnerOptions={partnerOptions}
            onPartnerSearch={onPartnerSearch}
            partnersLoading={partnersLoading}
            onPartnerChange={onPartnerChange}
            partnerError={partnerError}
            onCreateNew={setNewPartnerName}
          />
        )}
        <LocationCombobox
          id="receive-target-warehouse"
          creatable
          label={t("receive.toWarehouse")}
          scope={{ purpose: "stock" }}
          value={targetLocationId}
          onChange={onTargetChange}
          error={targetError}
          placeholder={t("receive.warehousePlaceholder")}
          searchPlaceholder={t("receive.searchWarehouse")}
          emptyMessage={
            locationsEmptyReason === "nothing-to-offer"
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
            value={externalReference}
            onChange={(event) => onExternalReferenceChange(event.target.value)}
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
            onAccepted={onPartnerChange}
            onClose={() => setNewPartnerName(null)}
            returnFocusId="receive-partner"
          />
        </Suspense>
      )}

      {partnersError != null && (
        <InlineQueryError error={partnersError} onRetry={onRetryPartners} />
      )}
      {!(openedFromOrder && hasOrderBlock) && orderNoteBlock}
      {ordersError != null && (
        <InlineQueryError error={ordersError} onRetry={onRetryOrders} />
      )}
      {locationsFailed && (
        <p role="alert" className="text-sm text-on-warning">
          {t("receive.warehouseFailed")}
        </p>
      )}
    </div>
  );
}
