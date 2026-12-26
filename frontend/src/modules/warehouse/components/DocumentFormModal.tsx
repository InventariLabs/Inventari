import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import { useFormGuard } from "@/hooks/useFormGuard";
import { partnerRoleOf } from "@/hooks/partnerRoles";
import { toast } from "sonner";
import { TriangleAlert } from "lucide-react";
import axios from "axios";
import { Button } from "@/components/ui/Button";
import { FormSheetFooter } from "@/components/ui/FormSheetFooter";
import { Sheet } from "@/components/ui/Sheet";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { extractApiError } from "@/lib/errors";
import { parseApiValidationErrors } from "@/lib/validationErrors";
import { useDocumentPlaces } from "@/modules/warehouse/hooks/useDocumentPlaces";
import {
  DocumentFormFields,
  FIELD_IDS,
} from "@/modules/warehouse/components/DocumentFormFields";
import { DocumentFormHeader } from "@/modules/warehouse/components/DocumentFormHeader";
import { DocumentLinesEditor } from "@/modules/warehouse/components/DocumentLinesEditor";
import {
  WorkspaceFormExtra,
  lineExtraFor,
} from "@/modules/warehouse/components/WorkspaceFormSlots";
import { DISCREPANCY_CODE_LABEL_KEYS } from "@/modules/warehouse/discrepancyCodes";
import { formatQuantityValue } from "@/utils/formatters";
import { documentTypeName } from "@/modules/warehouse/lib/documentTypeName";
import { useDocumentScanner } from "@/modules/warehouse/hooks/useDocumentScanner";
import { useDraftExtensions } from "@/modules/warehouse/hooks/useDraftExtensions";
import { useCreateDocument } from "@/modules/warehouse/hooks/useDocuments";
import { useDocumentEdit } from "@/modules/warehouse/hooks/useDocumentEdit";
import { useDocumentWorkspaceState } from "@/modules/warehouse/hooks/useDocumentWorkspaceState";
import type {
  DocumentInitialLine,
  DocumentWorkspace,
} from "@/modules/warehouse/hooks/useDocumentWorkspaceState";
import { useDocumentLineImport } from "@/modules/warehouse/hooks/useDocumentLineImport";
import { useDocumentProfile } from "@/modules/warehouse/hooks/useDocumentProfile";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import { rememberLastUsedLocations } from "@/modules/warehouse/lib/lastUsedLocations";
import {
  PartnerInlineCreate,
  usePartnerCreateLayer,
} from "@/modules/partners/moduleApi";
import { useDocumentPartnerOptions } from "@/modules/warehouse/hooks/useDocumentPartnerOptions";
import { useModules } from "@/contexts/ModulesContext";
import { useShowDocumentValue } from "@/modules/warehouse/hooks/useShowDocumentValue";
import { useQuickAddLine } from "@/modules/warehouse/hooks/useQuickAddLine";
import {
  lineFieldErrors,
  partnerRequiredErrorKey,
  type ReceiptDraftLine,
} from "@/modules/warehouse/components/documentFormShared";
import type {
  DocumentType,
  WarehouseDocument,
} from "@/modules/warehouse/types";
import type { TFunction } from "i18next";
import {
  useAsksBeforeClosing,
  PHONE_FORM_SECTION_TITLE,
  cn,
} from "@/module-sdk";

interface Props {
  document?: WarehouseDocument;
  initialType?: string;
  /** The shelf a new document starts on, when the form was opened from one. */
  initialSourceLocationId?: string;
  /** Goods a new document starts with, when the form was opened from them. */
  initialLines?: DocumentInitialLine[];
  onClose: () => void;
  /**
   * Called with the created document instead of plain onClose. The next step
   * after creating one is almost always to confirm it or add lines, and the
   * list gave no way through — the user had to find the new row themselves.
   */
  onCreated?: (created: WarehouseDocument) => void;
}

// Pasting rows is opened on request: its own chunk keeps the paste panels and
// the column mapping off the form a phone opens, even where that form is the
// way into a quarantine decision on the start screen.
const DocumentImportModal = lazy(() =>
  import("@/modules/warehouse/components/DocumentImportModal").then(
    (module) => ({ default: module.DocumentImportModal }),
  ),
);

/** Opens the source location list, for a search that found nothing there. */
function openSourceField() {
  document.getElementById(FIELD_IDS.source)?.click();
}

/** Records, per line, whether picking a product suggested a price. */
function recordingPriceHints(
  setAnswers: Dispatch<SetStateAction<Record<string, boolean>>>,
) {
  return (lineKey: string, suggested: boolean) =>
    setAnswers((previous) => ({ ...previous, [lineKey]: suggested }));
}

/** Move focus to the first field the validator rejected. */
function focusFirstInvalidField(errors: Record<string, string>) {
  const byId = [
    ["partner_id", FIELD_IDS.partner],
    ["source_location_id", FIELD_IDS.source],
    ["target_location_id", FIELD_IDS.target],
  ] as const;

  for (const [key, id] of byId) {
    if (errors[key]) {
      document.getElementById(id)?.focus();
      return;
    }
  }

  // Line-level errors render inside the editor; the field carries
  // aria-invalid, which is enough to find it without knowing the markup.
  requestAnimationFrame(() => {
    const firstInvalid = document.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    firstInvalid?.focus();
  });
}

/** What a line says, so a line the caller handed in can be told from one the
 * user wrote or changed. */
function lineSignature(line: {
  item_id?: string | null;
  product_template_id?: string | null;
  quantity: string | number;
}): string {
  return `${line.item_id ?? ""}|${line.product_template_id ?? ""}|${Number(line.quantity)}`;
}

/** The signatures of the lines the form was opened with. */
function initialLineSignatures(
  initialLines: DocumentInitialLine[] | undefined,
): Set<string> {
  return new Set((initialLines ?? []).map(lineSignature));
}

/** Whether a line says what it is about; the empty row the form opens with
 * does not, so it is neither counted nor missed a price on. */
function namesSomething(line: {
  item_id?: string | null;
  product_template_id?: string | null;
  name: string;
  barcode?: string;
}): boolean {
  return (
    !!line.item_id ||
    !!line.product_template_id ||
    !!line.name.trim() ||
    !!line.barcode?.trim()
  );
}

/** Whether any line on screen is the user's work rather than a handed-in one. */
function hasUserFilledLine(
  lines: Array<{
    item_id?: string | null;
    product_template_id?: string | null;
    name: string;
    barcode?: string;
    quantity: string | number;
  }>,
  prefilled: ReadonlySet<string>,
): boolean {
  return lines.some(
    (line) => namesSomething(line) && !prefilled.has(lineSignature(line)),
  );
}

/**
 * Reports whether the form holds work to the form guard. A new form holds
 * work once the user has filled something in; an existing document opens
 * with its own partner, locations and lines, so there work is any difference
 * from what it opened with. An open new-product panel is work in both: no line
 * holds what it says yet. Returns what it reported, so closing the form
 * asks the same question the navigation gate does.
 */
function useDocumentFormGuard(
  workspace: ReturnType<typeof useDocumentWorkspaceState>,
  hasUnsavedInput: boolean,
  quickAddOpen: boolean,
): boolean {
  const { t } = useTranslation("warehouse");
  // What Save would send, so a field the form carries cannot be left out.
  const snapshot = JSON.stringify(workspace.toUpdatePayload());
  const opened = useRef(snapshot);
  const changed = workspace.isEdit
    ? snapshot !== opened.current
    : hasUnsavedInput || !!workspace.scrapReason.code;
  const holdsWork = changed || quickAddOpen;
  useFormGuard(holdsWork, t("form.guardName"));
  useAsksBeforeClosing(holdsWork);
  return holdsWork;
}

/** A location the user picked, as opposed to none or the one handed in. */
function changedFrom(picked: string, prefilled?: string): boolean {
  return !!picked && picked !== prefilled;
}

/** The locations a form was opened with, so they are not mistaken for work. */
function openedAt(source?: string): { source?: string; target?: string } {
  return source ? { source } : {};
}

/**
 * What the submit button of a form says. One label per document
 * type, exhaustive over the union — the old ladder covered the four flow
 * families and let everything else fall through to "Create Receipt", so the
 * scrap and correction forms asked the operator to "create a receipt" while
 * doing the opposite.
 */
function discardCopy(t: TFunction, isEdit: boolean) {
  return isEdit
    ? {
        title: t("form.discardTitleEdit"),
        message: t("form.discardMessageEdit"),
      }
    : {
        title: t("form.discardTitle"),
        message: t("form.discardMessage"),
      };
}

function submitLabelFor(
  t: TFunction,
  docType: DocumentType,
  typeLabels: Record<string, string> | null | undefined,
  isEdit: boolean,
): string {
  if (isEdit) return t("common:form.save");
  // The organization's own label for the type, the one the register and the
  // document number already use, joins the stock name instead of replacing it.
  const customName = typeLabels?.[docType];
  if (customName) {
    return t("picker.createNamed", {
      type: documentTypeName(t, docType, customName),
    });
  }
  const labels: Record<DocumentType, string> = {
    IN: t("picker.createReceipt"),
    OUT: t("picker.createDispatch"),
    INT: t("picker.createTransfer"),
    INTERNAL_IN: t("picker.createInternalReceipt"),
    INTERNAL_OUT: t("picker.createInternalIssue"),
    CORRECTION: t("picker.createCorrection"),
    // A stock-count adjustment is a correction of the shelf, not a new kind.
    ADJUSTMENT: t("picker.createCorrection"),
    SCRAP: t("picker.createScrap"),
  };
  return labels[docType];
}

/** Whether a line still waits for a price. */
function isUnpriced(line: { unit_price?: string | null }): boolean {
  return line.unit_price == null || line.unit_price === "";
}

/**
 * The value-completeness signal — a document whose lines carry no price has
 * no accounting value. Says nothing while every line is priced. It speaks of
 * the document only: what the price sources answered differs from line to
 * line, so that answer stands under the line it is about.
 */
function MissingValueWarning({ lines }: { lines: ReceiptDraftLine[] }) {
  const { t } = useTranslation("warehouse");
  if (!lines.filter(namesSomething).some(isUnpriced)) return null;
  return (
    <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
      <TriangleAlert size={14} className="mt-0.5 shrink-0" />
      <span>{t("form.missingValueWarning")}</span>
    </div>
  );
}

/** Under a line that went looking for a price and came back without one. */
function LineNoPriceSource() {
  const { t } = useTranslation("warehouse");
  return (
    <p className="text-xs text-amber-800 dark:text-amber-300">
      {t("form.lineNoPriceSource")}
    </p>
  );
}

/** What a saved draft holds back of the line and why, and the way to drop it. */
function LineHeldBack({
  line,
  onClear,
}: {
  line: ReceiptDraftLine;
  onClear: () => void;
}) {
  const { t } = useTranslation(["warehouse", "common"]);
  if (!line.held) return null;
  const label = t("receive.heldQuantity");
  // Saving never holds more than the line brings.
  const quantity = Math.min(line.held.quantity, Number(line.quantity));
  const reason = t(DISCREPANCY_CODE_LABEL_KEYS[line.held.code]);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-on-warning">
      <span>
        {`${label}: ${formatQuantityValue(quantity)} · ${reason}`}
        {line.held.reason && ` · ${line.held.reason}`}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={`${t("common:actions.clear")}: ${label}`}
        onClick={onClear}
      >
        {t("common:actions.clear")}
      </Button>
    </div>
  );
}

/** What sits under a line: what it holds back, the price sources' answer, then
 *  other modules' fields. */
function lineNotes(
  showsPrices: boolean,
  answers: Record<string, boolean>,
  ...moduleExtra: Parameters<typeof lineExtraFor>
) {
  const [, workspace] = moduleExtra;
  const renderModuleExtra = lineExtraFor(...moduleExtra);
  return function renderLineExtra(line: ReceiptDraftLine) {
    const foundNoPrice = isUnpriced(line) && answers[line._key] === false;
    return (
      <>
        <LineHeldBack
          line={line}
          onClear={() =>
            workspace.updateLine(workspace.lines.indexOf(line), {
              held: undefined,
            })
          }
        />
        {showsPrices && foundNoPrice && <LineNoPriceSource />}
        {renderModuleExtra(line)}
      </>
    );
  };
}

/** What the partner field reads of the document being edited. */
function partnerFieldDoc(
  type: DocumentType,
  document?: { return_of_id?: string | null },
) {
  return { type, return_of_id: document?.return_of_id };
}

/** What the prefill reads besides the form it fills. */
interface DocumentLocationPrefillInput {
  locationsLoaded: boolean;
  /** The one place there is, when there is exactly one on offer. */
  onlyLocationId: string | null;
  prefilledLocations: MutableRefObject<{ source?: string; target?: string }>;
}

/**
 * Where a new document's source and target start: the locations this
 * document type was last given, when they still exist — and, when the
 * organization has one location left and the type names exactly one of its
 * ends, that location, put in the field rather than asked for. A transfer
 * names both ends, and with a single location there is nowhere to transfer
 * to — it gets no default, since its two fields cannot hold the same place.
 *
 * Only empty fields are filled, and both kinds of fill are marked in
 * `prefilledLocations` like the ones the reader hands in: the discard guard
 * must not read a default for the reader's work as unsaved input.
 */
function useDocumentLocationPrefill(
  {
    isEdit,
    docType,
    sourceLocationId,
    targetLocationId,
    requiresSource,
    requiresTarget,
    setSourceLocationId,
    setTargetLocationId,
  }: DocumentWorkspace,
  {
    locationsLoaded,
    onlyLocationId,
    prefilledLocations,
  }: DocumentLocationPrefillInput,
): void {
  useEffect(() => {
    if (isEdit || !locationsLoaded) return;
    // A new document starts with both places empty, as it starts with no
    // partner: a prefilled source read as a choice the form had already made.
    // Only a place the organization cannot choose between — the one stock
    // location it has — is put in the field, and it is named in the sentence
    // the picker shows rather than picked from a list of one.
    if (!onlyLocationId) return;
    if (requiresSource && !requiresTarget && !sourceLocationId) {
      setSourceLocationId(onlyLocationId);
      prefilledLocations.current.source = onlyLocationId;
    }
    if (requiresTarget && !requiresSource && !targetLocationId) {
      setTargetLocationId(onlyLocationId);
      prefilledLocations.current.target = onlyLocationId;
    }
  }, [
    isEdit,
    locationsLoaded,
    docType,
    onlyLocationId,
    sourceLocationId,
    targetLocationId,
    requiresSource,
    requiresTarget,
    setSourceLocationId,
    setTargetLocationId,
    prefilledLocations,
  ]);
}

/** The new-partner layer under the document's partner field; it hands the
 * focus back to that field when it closes. */
function DocumentPartnerCreate(
  props: Omit<ComponentProps<typeof PartnerInlineCreate>, "returnFocusId">,
) {
  return (
    <div className="mt-3">
      <PartnerInlineCreate {...props} returnFocusId={FIELD_IDS.partner} />
    </div>
  );
}

export default function DocumentFormModal({
  document,
  initialType,
  initialSourceLocationId,
  initialLines,
  onClose,
  onCreated,
}: Props) {
  // Move all hooks to top level to satisfy rules-of-hooks
  const { t } = useTranslation(["warehouse", "common"]);
  // when the Partners module is disabled, the partner query is gated
  // (empty list) and inline-create can't surface the new partner. Treat the
  // partner as optional in that case and show a notice instead of a dead
  // picker.
  const { isModuleEnabled } = useModules();
  const partnersEnabled = isModuleEnabled("partners");

  const { data: profile } = useDocumentProfile();
  // The server stamps this rate on every line that arrives without one
  // (`_apply_simple_rate_tax`), so the form says so before a total is approved.
  const defaultTaxRate =
    profile?.tax_handling === "SIMPLE_RATE" && profile.default_tax_rate != null
      ? String(profile.default_tax_rate)
      : undefined;
  // Same chain the server walks in `resolve_document_currency`: the
  // document's own currency, then the profile's explicit override, then the
  // organization. The profile alone starts empty on every new organization,
  // which is how every amount here came out as "51.40 ?".
  const linesCurrency = useDocumentCurrency(
    document?.currency ?? profile?.default_currency,
  );

  const workspace = useDocumentWorkspaceState({
    document,
    initialType,
    initialSourceLocationId,
    initialLines,
    partnersEnabled,
  });
  const {
    isEdit,
    docType,
    partnerId,
    sourceLocationId,
    targetLocationId,
    scheduledDate,
    notes,
    externalReference,
    lines,
    requiresSource,
    requiresTarget,
    requiresPartner,
    hasLines,
    setPartnerId,
    setSourceLocationId,
    setTargetLocationId,
    setScheduledDate,
    setNotes,
    setExternalReference,
    appendLine,
    addOrIncrementLine,
    replaceLinesFrom,
    appendImportedLines,
    addEmptyLine,
    removeLine,
    updateLine,
    consolidateLines,
    toCreatePayload,
    toUpdatePayload,
    validateForm,
    requiresItemId,
    placeErrors,
    splitsAcrossRecords,
    linesNameAProduct,
    replaceLine,
  } = workspace;
  // What other modules' fields on the form save before it is sent.
  const extensions = useDraftExtensions();
  // Price, VAT, totals and the empty-price warning belong to the documents
  // that carry a value — receipts and issues, internal ones included — and
  // only while the profile tracks value. A transfer, a correction or a
  // scrap is offered no price field, so nothing here asks the writer for
  // one either.
  const showValueFields = useShowDocumentValue(docType);
  const showTaxField =
    showValueFields && (profile?.tax_handling ?? "NONE") !== "NONE";
  // After the workspace: the picker reads the partner it holds, to name it
  // and to say whether the role set still allows it.
  const picker = useDocumentPartnerOptions(
    partnerFieldDoc(docType, document),
    partnerId,
  );
  const partnerRole = partnerRoleOf(picker.partnerTypes);
  // The picker folds shelf-total rows only where the executor can spend
  // them — one executor truth, mirrored from document_types.py.
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  // Server (422) errors, set by handleApiError; cleared on input change.
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  // Per line: did the price sources answer the pick? A miss on the first line
  // says nothing about the second, so the answer stands under its own line.
  const [priceHintByLine, setPriceHintByLine] = useState<
    Record<string, boolean>
  >({});
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  // fills the locations from the last used ones. Those are not the
  // user's work, so the discard guard must not count them as unsaved input.
  const prefilledLocations = useRef(openedAt(initialSourceLocationId));

  const createMutation = useCreateDocument();
  const edit = useDocumentEdit(document, onClose);
  const isLoading = createMutation.isPending || edit.isPending;

  // Live validation is derived in render (see `errors` below): once the
  // user has attempted submit, client errors add and clear as fields are
  // fixed. Server errors clear on the next input change.
  useEffect(() => {
    setServerErrors({});
  }, [lines, partnerId, sourceLocationId, targetLocationId, docType]);

  const quickAdd = useQuickAddLine(appendLine, {
    namesAProduct: linesNameAProduct,
    lines,
    replaceLine,
  });

  const {
    open: partnerCreateOpen,
    query: partnerCreateQuery,
    handleCreate: handlePartnerCreate,
    handleCreated: handlePartnerCreated,
    handleCancel: handlePartnerCreateCancel,
  } = usePartnerCreateLayer({
    roleTypes: picker.partnerTypes,
    onAccepted: setPartnerId,
  });

  const hasUnsavedInput =
    hasUserFilledLine(lines, initialLineSignatures(initialLines)) ||
    !!partnerId ||
    changedFrom(sourceLocationId, prefilledLocations.current.source) ||
    changedFrom(targetLocationId, prefilledLocations.current.target) ||
    !!(notes.trim() || externalReference.trim());

  const lineImport = useDocumentLineImport({
    documentId: document?.id,
    docType,
    sourceLocationId,
    requiresSource,
    hasUnsavedInput,
    replaceLinesFrom,
    appendImportedLines,
  });

  // The shell-wide navigation gate (the command palette, the header) and the
  // reader's own words after a session ended under the form both ask whether
  // the form holds work.
  const holdsWork = useDocumentFormGuard(
    workspace,
    hasUnsavedInput,
    quickAdd.quickAddOpen,
  );

  // when the inline partner-create popover is open, Esc/backdrop must
  // close the popover first — not discard the whole document form.
  //
  // Escape on a form holding work asks before it throws away the partner, the
  // locations and every line, since there is no way back. An existing
  // document that has not been touched holds none: it is closed as it is.
  const handleSheetClose = useCallback(() => {
    if (partnerCreateOpen) {
      handlePartnerCreateCancel();
    } else if (holdsWork) {
      setDiscardConfirmOpen(true);
    } else {
      onClose();
    }
  }, [partnerCreateOpen, handlePartnerCreateCancel, holdsWork, onClose]);

  // Map a backend line index to the current line's stable _key, so 422
  // errors stay attached to the right row after reorder/remove.
  const indexToKey = useCallback((i: number) => lines[i]?._key, [lines]);

  const handleApiError = useCallback(
    (err: Error) => {
      const detail = axios.isAxiosError(err)
        ? err.response?.data?.detail
        : undefined;
      const apiErrors = parseApiValidationErrors(detail, indexToKey);
      const fallback =
        isEdit && document
          ? t("errors.updateFailed")
          : t("errors.createFailed");
      if (Object.keys(apiErrors).length > 0) {
        setHasAttemptedSubmit(true);
        setServerErrors(apiErrors);
      }
      toast.error(
        extractApiError(err, fallback, { unit_price: t("lines.unitPrice") }),
      );
    },
    [indexToKey, t, isEdit, document],
  );

  // Set only where lines name a stock record; null while no source is chosen.
  const stockLocationId = requiresItemId ? sourceLocationId || null : undefined;

  const {
    handleCodeScanned,
    scanOpen,
    setScanOpen,
    scanLoading,
    isCameraActive,
    scannerError,
    isTorchOn,
    toggleTorch,
    restartCamera,
  } = useDocumentScanner({
    onAddOrIncrementLine: addOrIncrementLine,
    onOpenQuickAdd: quickAdd.openQuickAdd,
    stock: {
      locationId: stockLocationId,
      merge: splitsAcrossRecords,
      writeOff: docType === "SCRAP",
    },
  });

  const save = () => {
    if (isEdit && document) {
      edit.save(document.id, toUpdatePayload(), handleApiError);
      return;
    }

    const create = { data: toCreatePayload() };
    createMutation.mutate(create, {
      onSuccess: (created) => {
        rememberLastUsedLocations(docType, sourceLocationId, targetLocationId);
        toast.success(t("toast.created"));
        if (onCreated && created) onCreated(created);
        else onClose();
      },
      onError: handleApiError,
    });
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (!hasLines) {
      toast.error(t("lines.noLines"));
      return;
    }

    setHasAttemptedSubmit(true);
    const validationErrors = validateForm(picker.selectedPartnerOffered);

    if (Object.keys(validationErrors).length > 0) {
      const [firstField, firstKey] = Object.entries(validationErrors)[0];
      const messageKey =
        firstField === "partner_id" && firstKey === "errors.partnerRequired"
          ? partnerRequiredErrorKey(partnerRole, docType)
          : firstKey;
      toast.error(t(messageKey));
      // Focus follows the first problem. Leaving it on the submit button
      // means a keyboard or screen-reader user gets no route to the field
      // that stopped the save.
      focusFirstInvalidField(validationErrors);
      return;
    }

    // A module's own fields save first; one that refuses stops the save.
    if (!extensions.hasCallbacks()) return save();
    void extensions.runBeforeSubmit().then(save, handleApiError);
  };

  // Derived validation: client errors recompute in render once submit was
  // attempted; server errors persist until the next input change.
  const errors: Record<string, string> = {
    ...serverErrors,
    ...placeErrors,
    ...(hasAttemptedSubmit ? validateForm(picker.selectedPartnerOffered) : {}),
  };

  // The pickers offer a stock flow's set — what may hold stock, never a
  // place a module owns: a receipt into a server rack is the module's
  // transaction, not this form's, whatever the general lists mix. They search
  // the places on the server as the reader types, and an edited document's
  // own places are named by id, so opening one never silently clears where it
  // moves from or to.
  // What the form needs to know of the places before the reader opens a
  // picker: asked by id and by count, never found in a list of every location.
  const places = useDocumentPlaces({ stockLocationId });

  // A new document's places stay empty unless the organization has exactly
  // one it could use, in which case there is no choice to ask for; only
  // empty fields are filled either way.
  useDocumentLocationPrefill(workspace, {
    locationsLoaded: places.locationsLoaded,
    onlyLocationId: places.onlyLocationId,
    prefilledLocations,
  });

  const lineErrors = lineFieldErrors(errors, lines, t);

  const submitLabel = submitLabelFor(t, docType, profile?.type_labels, isEdit);

  return (
    <>
      <Sheet
        open
        onClose={handleSheetClose}
        maxWidth="6xl"
        aria-label={isEdit ? t("form.editTitle") : t("form.createTitle")}
        className="sm:max-w-4xl xl:max-w-6xl 3xl:max-w-7xl"
      >
        {/* `Sheet` already draws the panel — surface, radius, shadow and the
            90dvh cap. Repeating the cap here made the inner panel ask for the
            full 90dvh inside a parent whose border had already spent 2px of it,
            so the form scrolled on content that fits. */}
        <div
          data-testid="document-form-modal-shell"
          className="flex min-h-0 w-full flex-1 flex-col"
        >
          <DocumentFormHeader
            isEdit={isEdit}
            docType={docType}
            onClose={handleSheetClose}
            conflict={edit.conflict}
          />

          <form
            onSubmit={handleSubmit}
            className="flex-1 space-y-3.5 md:space-y-5 overflow-y-auto bg-surface-card p-5"
          >
            <section className="rounded-2xl border border-border bg-surface-raised/40 p-4 sm:p-5">
              <div className="mb-4 space-y-1">
                <p
                  className={cn(
                    "text-[10px] font-medium uppercase tracking-widest text-on-muted",
                    PHONE_FORM_SECTION_TITLE,
                  )}
                >
                  {t("form.documentSectionEyebrow")}
                </p>
                <p className="text-sm text-on-secondary">
                  {t("form.documentSectionHint")}
                </p>
              </div>

              <DocumentFormFields
                docType={docType}
                partnerRole={partnerRole}
                partnerId={partnerId}
                sourceLocationId={sourceLocationId}
                targetLocationId={targetLocationId}
                scheduledDate={scheduledDate}
                externalReference={externalReference}
                notes={notes}
                scrapReason={workspace.scrapReason}
                requiresPartner={requiresPartner}
                requiresSource={requiresSource}
                requiresTarget={requiresTarget}
                {...picker.fieldProps}
                partnersModuleDisabled={!partnersEnabled}
                locationsEmptyReason={places.emptyReason}
                errors={errors}
                onPartnerIdChange={setPartnerId}
                onSourceLocationIdChange={setSourceLocationId}
                onTargetLocationIdChange={setTargetLocationId}
                onScheduledDateChange={setScheduledDate}
                onExternalReferenceChange={setExternalReference}
                onNotesChange={setNotes}
                onPartnerCreate={
                  partnersEnabled ? handlePartnerCreate : undefined
                }
              />

              {partnerCreateOpen && partnersEnabled && (
                <DocumentPartnerCreate
                  initialName={partnerCreateQuery}
                  roleTypes={picker.partnerTypes}
                  onCreated={handlePartnerCreated}
                  onCancel={handlePartnerCreateCancel}
                />
              )}

              <WorkspaceFormExtra
                action="document"
                workspace={workspace}
                registerBeforeSubmit={extensions.registerBeforeSubmit}
                partnerId={partnerId || null}
                lines={lines}
              />
            </section>

            <section className="rounded-2xl border border-border bg-surface-card shadow-sm shadow-primary-100/20 overflow-visible">
              <div className="border-b border-border px-4 py-3 sm:px-5 sm:py-4">
                <p
                  className={cn(
                    "text-[10px] font-medium uppercase tracking-widest text-on-muted",
                    PHONE_FORM_SECTION_TITLE,
                  )}
                >
                  {t("form.linesSectionEyebrow")}
                </p>
                <p className="mt-1 text-sm text-on-secondary">
                  {t("form.linesSectionHint")}
                </p>
              </div>

              <div className="p-4 sm:p-5">
                <div className="mb-3 flex justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={lineImport.openImport}
                  >
                    {t("import.title")}
                  </Button>
                </div>
                <DocumentLinesEditor
                  lines={lines}
                  {...quickAdd.editorProps}
                  scanOpen={scanOpen}
                  scanLoading={scanLoading}
                  scannerError={scannerError}
                  isCameraActive={isCameraActive}
                  isTorchOn={isTorchOn}
                  showValueFields={showValueFields}
                  showTaxField={showTaxField}
                  defaultTaxRate={defaultTaxRate}
                  currency={linesCurrency}
                  partnerId={partnerId}
                  documentType={docType}
                  stockLocationId={stockLocationId}
                  stockLocationName={places.stockPlaceName}
                  onChangeSource={openSourceField}
                  needsStockRow={requiresItemId}
                  mergeStockRows={splitsAcrossRecords}
                  lineErrors={lineErrors}
                  onAddEmptyLine={addEmptyLine}
                  onConsolidate={consolidateLines}
                  onScanToggle={() => {
                    const next = !scanOpen;
                    setScanOpen(next);
                    if (next) {
                      restartCamera();
                    }
                  }}
                  onToggleTorch={toggleTorch}
                  onManualCode={handleCodeScanned}
                  onRemoveLine={removeLine}
                  onUpdateLine={updateLine}
                  renderLineExtra={lineNotes(
                    showValueFields,
                    priceHintByLine,
                    "document",
                    workspace,
                    extensions.registerBeforeSubmit,
                  )}
                  onPriceHintResult={recordingPriceHints(setPriceHintByLine)}
                />
                {showValueFields && <MissingValueWarning lines={lines} />}
              </div>
            </section>
          </form>

          <FormSheetFooter
            isPending={isLoading}
            lineCount={lines.filter(namesSomething).length}
            lineCountText={t("picker.lineCount", {
              count: lines.filter(namesSomething).length,
            })}
            cancelText={t("common:form.cancel")}
            submitText={submitLabel}
            onCancel={handleSheetClose}
            onSubmit={handleSubmit}
          />
        </div>
      </Sheet>

      {lineImport.importOpen && (
        <Suspense fallback={null}>
          <DocumentImportModal {...lineImport.modalProps} />
        </Suspense>
      )}

      <ConfirmDialog
        open={discardConfirmOpen}
        title={discardCopy(t, isEdit).title}
        message={discardCopy(t, isEdit).message}
        variant="danger"
        confirmLabel={t("form.discardConfirm")}
        cancelLabel={t("form.discardCancel")}
        onConfirm={() => {
          setDiscardConfirmOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardConfirmOpen(false)}
      />
    </>
  );
}
