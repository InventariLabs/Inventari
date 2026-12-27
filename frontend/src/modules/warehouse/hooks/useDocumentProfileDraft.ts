import { useCallback, useEffect, useRef, useState } from "react";
import { useDocumentTypeFormats } from "@/modules/warehouse/hooks/useDocumentProfile";
import { numberingSeriesWouldChange } from "@/modules/warehouse/lib/exampleNumber";
import type {
  DocumentProfile,
  DocumentProfileUpdate,
  TaxHandling,
} from "@/modules/warehouse/types";

const toString = (v: string | number | null | undefined): string => {
  if (v === null || v === undefined) return "";
  return String(v);
};

/** Labels the screen has a field for; anything else in the saved table (the
 *  sales order's `SO` label, for one) is carried through a save untouched. */
const EDITABLE_TYPE_LABELS = new Set([
  "IN",
  "OUT",
  "INT",
  "INTERNAL_IN",
  "INTERNAL_OUT",
  "CORRECTION",
  "SCRAP",
  "ADJUSTMENT",
]);

/** The profile screen's whole draft — every field it holds state for. */
export interface ProfileDraft {
  valueTracking: boolean;
  taxHandling: TaxHandling;
  defaultTaxRate: string;
  requireTaxId: boolean | null;
  requireUnitPrice: boolean;
  confirmShelfByScan: boolean;
  quarantineLocationId: string;
  numberingFormat: string;
  numberPadding: number;
  typeLabelIN: string;
  typeLabelOUT: string;
  typeLabelINT: string;
  typeLabelInternalIn: string;
  typeLabelInternalOut: string;
  typeLabelCORR: string;
  typeLabelSCRAP: string;
  typeLabelADJ: string;
  defaultCurrency: string;
  approvalThreshold: string;
  approvalRequiredTypes: string[];
}

function anyDiffers(pairs: Array<[unknown, unknown]>): boolean {
  return pairs.some(([drafted, saved]) => drafted !== saved);
}

/**
 * Compared with the profile the query holds, not a snapshot at mount, so a
 * refetch with a new saved value leaves a different draft dirty.
 */
function draftDiffers(draft: ProfileDraft, profile: DocumentProfile): boolean {
  return anyDiffers([
    [draft.valueTracking, profile.value_tracking_enabled],
    [draft.taxHandling, profile.tax_handling as TaxHandling],
    [draft.defaultTaxRate, toString(profile.default_tax_rate)],
    [draft.requireTaxId, profile.require_partner_tax_id],
    // Counted as screen and payload count it: the requirement stands only with
    // value tracking on, so a row saved with it off loads clean.
    [
      draft.requireUnitPrice,
      profile.require_unit_price && profile.value_tracking_enabled,
    ],
    [draft.confirmShelfByScan, profile.confirm_shelf_by_scan],
    [draft.quarantineLocationId, profile.quarantine_location_id ?? ""],
    [draft.numberingFormat, profile.numbering_format],
    [draft.numberPadding, profile.number_padding],
    [draft.typeLabelIN, profile.type_labels?.IN ?? ""],
    [draft.typeLabelOUT, profile.type_labels?.OUT ?? ""],
    [draft.typeLabelINT, profile.type_labels?.INT ?? ""],
    [draft.typeLabelInternalIn, profile.type_labels?.INTERNAL_IN ?? ""],
    [draft.typeLabelInternalOut, profile.type_labels?.INTERNAL_OUT ?? ""],
    [draft.typeLabelCORR, profile.type_labels?.CORRECTION ?? ""],
    [draft.typeLabelSCRAP, profile.type_labels?.SCRAP ?? ""],
    [draft.typeLabelADJ, profile.type_labels?.ADJUSTMENT ?? ""],
    [draft.defaultCurrency, toString(profile.default_currency ?? "")],
    [draft.approvalThreshold, toString(profile.approval_threshold)],
    [
      draft.approvalRequiredTypes.join("\u0000"),
      (profile.approval_required_for_types ?? []).join("\u0000"),
    ],
  ]);
}

export function buildProfileUpdate(
  draft: ProfileDraft,
  existingTypeLabels?: Record<string, string> | null,
): DocumentProfileUpdate {
  const typeLabels: Record<string, string> = {};
  for (const [key, value] of Object.entries(existingTypeLabels ?? {})) {
    if (!EDITABLE_TYPE_LABELS.has(key) && value.trim()) {
      typeLabels[key] = value.trim();
    }
  }
  if (draft.typeLabelIN.trim()) typeLabels.IN = draft.typeLabelIN.trim();
  if (draft.typeLabelOUT.trim()) typeLabels.OUT = draft.typeLabelOUT.trim();
  if (draft.typeLabelINT.trim()) typeLabels.INT = draft.typeLabelINT.trim();
  if (draft.typeLabelInternalIn.trim())
    typeLabels.INTERNAL_IN = draft.typeLabelInternalIn.trim();
  if (draft.typeLabelInternalOut.trim())
    typeLabels.INTERNAL_OUT = draft.typeLabelInternalOut.trim();
  if (draft.typeLabelCORR.trim())
    typeLabels.CORRECTION = draft.typeLabelCORR.trim();
  if (draft.typeLabelSCRAP.trim())
    typeLabels.SCRAP = draft.typeLabelSCRAP.trim();
  if (draft.typeLabelADJ.trim())
    typeLabels.ADJUSTMENT = draft.typeLabelADJ.trim();

  return {
    value_tracking_enabled: draft.valueTracking,
    tax_handling: draft.taxHandling,
    default_tax_rate: toString(draft.defaultTaxRate).trim() || null,
    require_partner_tax_id: draft.requireTaxId,
    // Requiring a price on a form that shows none would leave unsaveable
    // documents, so turning value tracking off drops the requirement.
    require_unit_price: draft.valueTracking && draft.requireUnitPrice,
    confirm_shelf_by_scan: draft.confirmShelfByScan,
    quarantine_location_id: draft.quarantineLocationId || null,
    numbering_format: draft.numberingFormat.trim() || undefined,
    number_padding: draft.numberPadding,
    type_labels: Object.keys(typeLabels).length > 0 ? typeLabels : null,
    default_currency:
      toString(draft.defaultCurrency).trim().toUpperCase() || null,
    approval_threshold: toString(draft.approvalThreshold).trim() || null,
    // Always sent: the backend reads presence, and an emptied list must be
    // saved.
    approval_required_for_types: draft.approvalRequiredTypes,
  };
}

/** The screen's fields, their draft, and whether it differs from the saved
 * profile. */
export function useDocumentProfileDraft(profile: DocumentProfile | undefined) {
  const [selectedPreset, setSelectedPreset] = useState("");
  // A type's own format wins over the profile's: warning and example read it.
  const { data: sequenceFormats } = useDocumentTypeFormats();
  // Unanswered or failed formats: which prefixes a label reaches is unknown.
  const sequenceFormatsUnknown = sequenceFormats === undefined;
  const profileSyncedRef = useRef(false);
  // For one render a loaded profile differs from the empty defaults; Save must
  // not flash.
  const [synced, setSynced] = useState(false);

  const [valueTracking, setValueTracking] = useState(false);
  const [taxHandling, setTaxHandling] = useState<TaxHandling>("NONE");
  const [defaultTaxRate, setDefaultTaxRate] = useState("");
  const [requireTaxId, setRequireTaxId] = useState<boolean | null>(false);
  const [requireUnitPrice, setRequireUnitPrice] = useState(false);
  const [confirmShelfByScan, setConfirmShelfByScan] = useState(false);
  const [quarantineLocationId, setQuarantineLocationId] = useState("");
  const [numberingFormat, setNumberingFormat] = useState("");
  const [numberPadding, setNumberPadding] = useState(4);
  const [typeLabelIN, setTypeLabelIN] = useState("");
  const [typeLabelOUT, setTypeLabelOUT] = useState("");
  const [typeLabelINT, setTypeLabelINT] = useState("");
  const [typeLabelInternalIn, setTypeLabelInternalIn] = useState("");
  const [typeLabelInternalOut, setTypeLabelInternalOut] = useState("");
  const [typeLabelCORR, setTypeLabelCORR] = useState("");
  const [typeLabelSCRAP, setTypeLabelSCRAP] = useState("");
  const [typeLabelADJ, setTypeLabelADJ] = useState("");
  const [defaultCurrency, setDefaultCurrency] = useState("");
  const [approvalThreshold, setApprovalThreshold] = useState("");
  const [approvalRequiredTypes, setApprovalRequiredTypes] = useState<string[]>(
    [],
  );

  const syncLocalState = useCallback((p: DocumentProfile) => {
    setSelectedPreset(p.name ?? "");
    setValueTracking(p.value_tracking_enabled);
    setTaxHandling(p.tax_handling as TaxHandling);
    setDefaultTaxRate(toString(p.default_tax_rate));
    setRequireTaxId(p.require_partner_tax_id);
    setRequireUnitPrice(p.require_unit_price);
    setConfirmShelfByScan(p.confirm_shelf_by_scan);
    setQuarantineLocationId(p.quarantine_location_id ?? "");
    setNumberingFormat(p.numbering_format);
    setNumberPadding(p.number_padding);
    setTypeLabelIN(p.type_labels?.IN ?? "");
    setTypeLabelOUT(p.type_labels?.OUT ?? "");
    setTypeLabelINT(p.type_labels?.INT ?? "");
    setTypeLabelInternalIn(p.type_labels?.INTERNAL_IN ?? "");
    setTypeLabelInternalOut(p.type_labels?.INTERNAL_OUT ?? "");
    setTypeLabelCORR(p.type_labels?.CORRECTION ?? "");
    setTypeLabelSCRAP(p.type_labels?.SCRAP ?? "");
    setTypeLabelADJ(p.type_labels?.ADJUSTMENT ?? "");
    setDefaultCurrency(p.default_currency ?? "");
    setApprovalThreshold(toString(p.approval_threshold));
    setApprovalRequiredTypes(
      Array.isArray(p.approval_required_for_types)
        ? p.approval_required_for_types
        : [],
    );
  }, []);

  useEffect(() => {
    if (!profile || profileSyncedRef.current) return;
    profileSyncedRef.current = true;
    syncLocalState(profile);
    setSynced(true);
  }, [profile, syncLocalState]);

  // What Save sends; `isDirty` offers Save and arms the leave question.
  const draft: ProfileDraft = {
    valueTracking,
    taxHandling,
    defaultTaxRate,
    requireTaxId,
    // Gated as in the payload, so the draft saves what the screen shows.
    requireUnitPrice: valueTracking && requireUnitPrice,
    confirmShelfByScan,
    quarantineLocationId,
    numberingFormat,
    numberPadding,
    typeLabelIN,
    typeLabelOUT,
    typeLabelINT,
    typeLabelInternalIn,
    typeLabelInternalOut,
    typeLabelCORR,
    typeLabelSCRAP,
    typeLabelADJ,
    defaultCurrency,
    approvalThreshold,
    approvalRequiredTypes,
  };
  const isDirty = synced && !!profile && draftDiffers(draft, profile);
  const update = buildProfileUpdate(draft, profile?.type_labels);
  const numberingSeriesChange =
    isDirty &&
    !!profile &&
    numberingSeriesWouldChange(
      {
        numberingFormat: profile.numbering_format,
        typeLabels: profile.type_labels,
        sequenceFormats,
      },
      {
        numberingFormat: update.numbering_format ?? profile.numbering_format,
        typeLabels: update.type_labels ?? null,
        sequenceFormats,
        sequenceFormatsUnknown,
      },
    );

  return {
    selectedPreset,
    setSelectedPreset,
    valueTracking,
    setValueTracking,
    taxHandling,
    setTaxHandling,
    defaultTaxRate,
    setDefaultTaxRate,
    requireTaxId,
    setRequireTaxId,
    requireUnitPrice,
    setRequireUnitPrice,
    confirmShelfByScan,
    setConfirmShelfByScan,
    quarantineLocationId,
    setQuarantineLocationId,
    numberingFormat,
    setNumberingFormat,
    numberPadding,
    setNumberPadding,
    typeLabelIN,
    setTypeLabelIN,
    typeLabelOUT,
    setTypeLabelOUT,
    typeLabelINT,
    setTypeLabelINT,
    typeLabelInternalIn,
    setTypeLabelInternalIn,
    typeLabelInternalOut,
    setTypeLabelInternalOut,
    typeLabelCORR,
    setTypeLabelCORR,
    typeLabelSCRAP,
    setTypeLabelSCRAP,
    typeLabelADJ,
    setTypeLabelADJ,
    defaultCurrency,
    setDefaultCurrency,
    approvalThreshold,
    setApprovalThreshold,
    approvalRequiredTypes,
    setApprovalRequiredTypes,
    draft,
    isDirty,
    numberingSeriesChange,
    receiptSequenceFormat: sequenceFormats?.IN,
    syncLocalState,
  };
}
