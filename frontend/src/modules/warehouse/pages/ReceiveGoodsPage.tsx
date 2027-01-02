import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { TypedSlot } from "@/components/Slot";
import type {
  DocumentMetaData,
  RegisterBeforeSubmit,
  SetMetaData,
} from "@/lib/moduleRegistry";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useReturnTarget } from "@/hooks/useReturnTarget";
import { partnerRoleOfType } from "@/hooks/partnerRoles";
import { useDocumentMetaData } from "@/modules/warehouse/hooks/useDocumentMetaData";
import { useDraftExtensions } from "@/modules/warehouse/hooks/useDraftExtensions";
import { useReceiptActions } from "@/modules/warehouse/hooks/useReceiptActions";
import { useReceiptChecks } from "@/modules/warehouse/hooks/useReceiptChecks";
import { useReceiptData } from "@/modules/warehouse/hooks/useReceiptData";
import {
  useReceiptDraft,
  useReceiptGuard,
} from "@/modules/warehouse/hooks/useReceiptDraft";
import { useReceiptEntry } from "@/modules/warehouse/hooks/useReceiptEntry";
import { useReceiptOrder } from "@/modules/warehouse/hooks/useReceiptOrder";
import WmsReceivingPending from "@/modules/warehouse/components/receiving/WmsReceivingPending";
import { ReceiveFooter } from "@/modules/warehouse/components/receive/ReceiveFooter";
import { ReceiveHeaderFields } from "@/modules/warehouse/components/receive/ReceiveHeaderFields";
import { ReceiveLinesCard } from "@/modules/warehouse/components/receive/ReceiveLinesCard";
import { OrderOpenReceipts } from "@/modules/warehouse/components/receive/OrderOpenReceipts";
import {
  ImportSheet,
  PasteRefusedNotice,
  type RefusedPaste,
} from "@/modules/warehouse/components/receive/ReceivePaste";
import {
  ReceivePhoneStart,
  type PhoneDoor,
} from "@/modules/warehouse/components/receive/ReceivePhoneStart";
import { ReceiveResult } from "@/modules/warehouse/components/receive/ReceiveResult";
import {
  draftLineView,
  type ReceiveDraftLine,
  type ReceiveSource,
} from "@/modules/warehouse/components/receive/receiveDraft";
import type {
  DocumentCreate,
  DocumentType,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/** The button says what the press does for this source. */
function postLabel(t: TFunction, source: ReceiveSource): string {
  switch (source) {
    case "return":
      return t("receive.post.return");
    case "internal":
      return t("receive.post.internal");
    default:
      return t("receive.post.supplier");
  }
}

/** What an empty sheet can do: only a delivery may wait on an order. */
function emptyHint(t: TFunction, source: ReceiveSource): string {
  return source === "supplier"
    ? t("receive.emptyHint")
    : t("receive.emptyHintAny");
}

/** Back goes where the reader came from, else to the warehouse start. */
function useReceiveHeader(posted: WarehouseDocument | null, canWrite: boolean) {
  const { t } = useTranslation("warehouse");
  const { setHeader } = useModulePageHeader();
  const backTo = useReturnTarget() ?? "/warehouse/todo";
  const heading = receiveHeading(t, posted);
  useEffect(() => {
    setHeader({
      title: heading,
      subtitle: posted || !canWrite ? undefined : t("receive.subtitle"),
      backTo,
    });
  }, [backTo, canWrite, heading, posted, setHeader, t]);
}

/** The heading the sheet or its answer wears. */
function receiveHeading(
  t: TFunction,
  posted: WarehouseDocument | null,
): string {
  if (!posted) return t("receive.title");
  return posted.status === "PENDING_APPROVAL"
    ? t("posted.pendingTitle")
    : t("receive.success.heading");
}

/**
 * A receipt posted without a price is worth nothing in the register, so the
 * sheet says so before the post, with a way to a folded price column.
 */
function unpricedCount(
  lines: ReceiveDraftLine[],
  valueNeeded: boolean,
): number {
  if (!valueNeeded) return 0;
  return lines.filter((line) => line.unitPrice.trim() === "").length;
}

function UnpricedLinesNotice({
  unpriced,
  pricesShown,
  onShowPrices,
}: {
  unpriced: number;
  pricesShown: boolean;
  onShowPrices: () => void;
}) {
  const { t } = useTranslation("warehouse");
  if (unpriced === 0) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-amber-50 px-4 py-3 text-sm text-on-warning"
    >
      <span>{t("receive.unpricedLines", { total: unpriced })}</span>
      {!pricesShown && (
        <Button type="button" variant="ghost" size="sm" onClick={onShowPrices}>
          {t("receive.addPrices")}
        </Button>
      )}
    </div>
  );
}

/** The footer's count, when every row is in one unit. */
function totalQuantity(totals: {
  quantity: string | null;
  unit: string | null;
}) {
  return totals.quantity && totals.unit
    ? { value: totals.quantity, unit: totals.unit }
    : null;
}

/** Ctrl/Cmd+Enter posts from anywhere, listening on the window so the page's
 *  markup stays non-interactive. Off on the result screen and during import,
 *  where Enter belongs to the paste. */
function usePostShortcut(
  post: () => void,
  result: object | null,
  importing: boolean,
) {
  useEffect(() => {
    if (result || importing) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      // A held shortcut is one press, not one per repeat.
      if (event.repeat) return;
      if (!(event.ctrlKey || event.metaKey) || event.key !== "Enter") return;
      event.preventDefault();
      post();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [importing, post, result]);
}

/** The supplier named on the phone's first card before its receipt exists. */
function phonePartnerName(
  options: { id: string; name: string }[],
  partnerId: string,
): string | null {
  return options.find((option) => option.id === partnerId)?.name ?? null;
}

/** The partner field the phone's card carries, only for an outside delivery. */
function phonePartnerId(
  partnersEnabled: boolean,
  source: ReceiveSource,
  partnerId: string,
): string | null {
  return partnersEnabled && source !== "internal" ? partnerId || null : null;
}

/** The order whose open-receipts warning the phone's own start hides. */
function orderForReceiptWarning<T>(
  phoneDoor: PhoneDoor | null,
  phoneSheet: boolean,
  order: T | null,
): T | null {
  return phoneDoor?.starting || phoneSheet ? null : order;
}

/** The phone's line-by-line card while the receipt does not exist yet. */
function PhoneReceivingSheet(props: {
  open: boolean;
  enabled: boolean;
  lines: ReceiveDraftLine[];
  partnerId: string | null;
  partnerName: string | null;
  targetLocationId: string;
  buildPayload: (targets: Record<string, string | null>) => DocumentCreate;
  onClose: () => void;
}) {
  if (!props.open || !props.enabled) return null;
  return (
    <WmsReceivingPending
      lines={props.lines}
      partnerId={props.partnerId}
      partnerName={props.partnerName}
      targetLocationId={props.targetLocationId}
      buildPayload={props.buildPayload}
      onClose={props.onClose}
    />
  );
}

/** What other modules may add among the sheet's document-level fields. */
function ReceiveDraftSlot({
  partnerId,
  partnersEnabled,
  docType,
  lines,
  meta,
  registerBeforeSubmit,
}: {
  partnerId: string;
  partnersEnabled: boolean;
  docType: DocumentType;
  lines: ReceiveDraftLine[];
  meta: { metaData: DocumentMetaData; setMetaData: SetMetaData };
  registerBeforeSubmit: RegisterBeforeSubmit;
}) {
  return (
    <TypedSlot
      name="document_form_extra"
      data={{
        action: "receive",
        documentType: docType,
        partnerId: (partnersEnabled && partnerId) || null,
        lines: lines.map(draftLineView),
        metaData: meta.metaData,
        setMetaData: meta.setMetaData,
        registerBeforeSubmit,
      }}
    />
  );
}

export default function ReceiveGoodsPage() {
  const { t } = useTranslation("warehouse");
  const canWrite = useCanWrite("warehouse");
  const draft = useReceiptDraft();
  const { source, docType, partnerId, lines, partnersEnabled } = draft;
  const entry = useReceiptEntry(lines, draft.setLines);
  const { goods } = entry;
  const checks = useReceiptChecks(draft, {
    scanRef: goods.scanRef,
    setFocusLineKey: entry.setFocusLineKey,
  });
  const order = useReceiptOrder(draft, {
    setFocusLineKey: entry.setFocusLineKey,
    clearError: () => checks.report(null),
  });
  const data = useReceiptData(draft, order.chosen);
  const { partnerPicker, plan, totals, short } = data;
  // What other modules' fields on this sheet save before it is sent, and
  // what they put on the document itself.
  const extensions = useDraftExtensions();
  const documentMeta = useDocumentMetaData();
  const actions = useReceiptActions({
    canWrite,
    draft,
    metaData: documentMeta.metaData,
    checks,
    runBeforeSubmit: extensions.runBeforeSubmit,
    summary: { totals, order: order.chosen, shortCount: short.count },
  });
  const { result, phone, post } = actions;
  const holdsWork = useReceiptGuard(draft, order, result !== null);
  const [importOpen, setImportOpen] = useState(false);
  // Kept until the next paste, so the reader sees the refused rows.
  const [refused, setRefused] = useState<RefusedPaste | null>(null);

  // preventScroll: a phone would otherwise open with the title and the source
  // choice above the screen.
  useEffect(() => {
    if (!result) goods.scanRef.current?.focus({ preventScroll: true });
  }, [result, goods.scanRef]);

  useReceiveHeader(result?.document ?? null, canWrite);

  usePostShortcut(post, result, importOpen);

  if (result) {
    return (
      <ReceiveResult
        posted={result}
        partnerRole={partnerRoleOfType(partnerPicker.selectedType)}
        onAnother={() => {
          actions.clearResult();
          draft.setLines([]);
          draft.setExternalReference("");
          draft.setPartnerId("");
          order.forget();
          setRefused(null);
          documentMeta.resetMetaData();
        }}
      />
    );
  }

  // Said before any field is filled: an account that cannot post sees no
  // pickers.
  if (!canWrite) {
    return (
      <ReadOnlyNotice
        module="warehouse"
        instead={{
          to: "/warehouse/history",
          label: t("navigation.history"),
        }}
      />
    );
  }

  // The delivery's own fields, under the scanned goods on a phone.
  const delivered = (
    <>
      <Card className="p-4">
        <ReceiveHeaderFields
          source={source}
          docType={docType}
          onSourceChange={order.changeSource}
          partner={{
            enabled: partnersEnabled,
            id: partnerId,
            options: partnerPicker.options,
            onSearch: partnerPicker.setSearch,
            loading: partnerPicker.loading,
            error: partnerPicker.error,
            onRetry: partnerPicker.retry,
            onChange: order.changePartner,
            problem: checks.problems.partner,
          }}
          target={{
            locationId: draft.targetLocationId,
            onChange: draft.setTargetLocationId,
            problem: checks.problems.warehouse,
            emptyReason: data.locations.emptyReason,
            failed: data.locations.isError,
          }}
          reference={{
            value: draft.externalReference,
            onChange: draft.setExternalReference,
          }}
          orders={order.field}
        />
      </Card>

      <OrderOpenReceipts
        order={orderForReceiptWarning(
          phone.door,
          phone.sheetOpen,
          order.chosen,
        )}
      />

      <ReceiveDraftSlot
        partnerId={partnerId}
        partnersEnabled={partnersEnabled}
        docType={docType}
        lines={lines}
        meta={documentMeta}
        registerBeforeSubmit={extensions.registerBeforeSubmit}
      />
    </>
  );

  return (
    <div className="space-y-4">
      {phone.door ? (
        <ReceivePhoneStart
          door={phone.door}
          counting={phone.sheetOpen}
          orderId={order.chosen?.id ?? null}
          ordersLoading={order.loading}
          goods={goods}
          error={checks.problems.loose ?? checks.postError}
        >
          {delivered}
        </ReceivePhoneStart>
      ) : (
        <>
          {delivered}

          <ReceiveLinesCard
            registerBeforeSubmit={extensions.registerBeforeSubmit}
            lines={lines}
            emptyHint={emptyHint(t, source)}
            view={{
              showPrices: draft.prices.shown,
              currency: data.currency,
              taxHandling: data.taxHandling,
              canWrite,
            }}
            marks={{
              plans: plan.plansByKey,
              planFetching: plan.isFetching,
              shortKeys: short.rowKeys,
              ...checks.marks,
            }}
            focus={{
              scanRef: goods.scanRef,
              lineKey: entry.focusLineKey,
              onHandled: entry.focusHandled,
            }}
            edit={{
              onSelectProduct: goods.onSelect,
              onUpdate: goods.onUpdate,
              onRemove: goods.onRemove,
              onAddLot: entry.addLot,
              onQuantityEnter: entry.quantityEnter,
            }}
            onOpenImport={() => setImportOpen(true)}
            onTogglePrices={() => draft.prices.choose(!draft.prices.shown)}
          />

          {refused && <PasteRefusedNotice refused={refused} />}

          <UnpricedLinesNotice
            unpriced={unpricedCount(lines, draft.prices.needed)}
            pricesShown={draft.prices.shown}
            onShowPrices={() => draft.prices.choose(true)}
          />

          {plan.error != null && (
            <p role="alert" className="text-sm text-on-warning">
              {t("receive.errors.previewFailed")}
            </p>
          )}

          <ReceiveFooter
            lineCount={totals.count}
            quantity={totalQuantity(totals)}
            shortCount={short.count}
            fromOrder={order.chosen !== null}
            untouched={!holdsWork}
            problemText={checks.problems.loose}
            postLabel={postLabel(t, source)}
            postError={checks.postError}
            postErrorFix={checks.postErrorFix}
            canWrite={canWrite}
            savingDraft={actions.savingDraft}
            posting={actions.posting}
            onFinishLater={() => void actions.finishLater()}
            onPost={() => void post()}
          />
        </>
      )}

      {actions.dialogs}

      <PhoneReceivingSheet
        open={phone.sheetOpen}
        enabled={phone.door !== null}
        lines={lines}
        partnerId={phonePartnerId(partnersEnabled, source, partnerId)}
        partnerName={phonePartnerName(partnerPicker.options, partnerId)}
        targetLocationId={draft.targetLocationId}
        buildPayload={phone.payload}
        onClose={phone.closeSheet}
      />

      <ImportSheet
        open={importOpen}
        target={{ documentType: docType, holdsUnsavedWork: holdsWork }}
        lines={lines}
        setLines={draft.setLines}
        setRefused={setRefused}
        onClose={() => setImportOpen(false)}
      />
    </div>
  );
}
