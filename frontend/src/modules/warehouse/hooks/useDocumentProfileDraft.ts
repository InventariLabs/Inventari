import { useCallback, useEffect, useRef, useState } from "react";
import { useDocumentTypeFormats } from "@/modules/warehouse/hooks/useDocumentProfile";
import { numberingSeriesWouldChange } from "@/modules/warehouse/lib/exampleNumber";
import {
  DOCUMENT_TYPES,
  type DocumentProfile,
  type DocumentProfileUpdate,
  type TaxHandling,
} from "@/modules/warehouse/types";

const toString = (v: string | number | null | undefined): string => {
  if (v === null || v === undefined) return "";
  return String(v);
};

/** The types the screen has a label field for; anything else in the saved table
 *  (the sales order's `SO` label, for one) is carried through a save untouched. */
const LABELLED_TYPES = [...DOCUMENT_TYPES, "ADJUSTMENT"] as const;
export type LabelledType = (typeof LABELLED_TYPES)[number];
export type TypeLabels = Record<LabelledType, string>;

const isLabelled = (key: string) =>
  (LABELLED_TYPES as readonly string[]).includes(key);

const typeLabelsOf = (saved?: Record<string, string> | null): TypeLabels =>
  Object.fromEntries(
    LABELLED_TYPES.map((type) => [type, saved?.[type] ?? ""]),
  ) as TypeLabels;

interface PricingDraft {
  valueTracking: boolean;
  taxHandling: TaxHandling;
  defaultTaxRate: string;
  defaultCurrency: string;
  requireUnitPrice: boolean;
}

interface NumberingDraft {
  numberingFormat: string;
  numberPadding: number;
  typeLabels: TypeLabels;
}

interface ApprovalDraft {
  approvalThreshold: string;
  approvalRequiredTypes: string[];
}

/** Single rules, each set in a section of its own. */
interface RuleDraft {
  requireTaxId: boolean | null;
  confirmShelfByScan: boolean;
  quarantineLocationId: string;
}

/** The fields, grouped by what changes together. */
interface DraftGroups {
  pricing: PricingDraft;
  numbering: NumberingDraft;
  approvals: ApprovalDraft;
  rules: RuleDraft;
}

type ProfileDraft = PricingDraft & NumberingDraft & ApprovalDraft & RuleDraft;

interface DraftGroup<T> {
  values: T;
  change: (part: Partial<T>) => void;
}

const EMPTY: DraftGroups = {
  pricing: {
    valueTracking: false,
    taxHandling: "NONE",
    defaultTaxRate: "",
    defaultCurrency: "",
    requireUnitPrice: false,
  },
  numbering: {
    numberingFormat: "",
    numberPadding: 4,
    typeLabels: typeLabelsOf(),
  },
  approvals: { approvalThreshold: "", approvalRequiredTypes: [] },
  rules: {
    requireTaxId: false,
    confirmShelfByScan: false,
    quarantineLocationId: "",
  },
};

function groupsOf(p: DocumentProfile): DraftGroups {
  return {
    pricing: {
      valueTracking: p.value_tracking_enabled,
      taxHandling: p.tax_handling as TaxHandling,
      defaultTaxRate: toString(p.default_tax_rate),
      defaultCurrency: p.default_currency ?? "",
      requireUnitPrice: p.require_unit_price,
    },
    numbering: {
      numberingFormat: p.numbering_format,
      numberPadding: p.number_padding,
      typeLabels: typeLabelsOf(p.type_labels),
    },
    approvals: {
      approvalThreshold: toString(p.approval_threshold),
      approvalRequiredTypes: Array.isArray(p.approval_required_for_types)
        ? p.approval_required_for_types
        : [],
    },
    rules: {
      requireTaxId: p.require_partner_tax_id,
      confirmShelfByScan: p.confirm_shelf_by_scan,
      quarantineLocationId: p.quarantine_location_id ?? "",
    },
  };
}

/** The draft as the screen shows it and Save sends it: a price is required
 * only while value tracking is on. */
function draftOf({
  pricing,
  numbering,
  approvals,
  rules,
}: DraftGroups): ProfileDraft {
  return {
    ...pricing,
    ...numbering,
    ...approvals,
    ...rules,
    requireUnitPrice: pricing.valueTracking && pricing.requireUnitPrice,
  };
}

/**
 * Compared with the profile the query holds, not a snapshot at mount, so a
 * refetch with a new saved value leaves a different draft dirty.
 */
function draftDiffers(draft: ProfileDraft, profile: DocumentProfile): boolean {
  const saved = draftOf(groupsOf(profile));
  return (Object.keys(saved) as (keyof ProfileDraft)[]).some(
    (key) => JSON.stringify(draft[key]) !== JSON.stringify(saved[key]),
  );
}

function buildProfileUpdate(
  draft: ProfileDraft,
  existingTypeLabels?: Record<string, string> | null,
): DocumentProfileUpdate {
  const typeLabels: Record<string, string> = {};
  for (const [key, value] of [
    ...Object.entries(existingTypeLabels ?? {}).filter(
      ([key]) => !isLabelled(key),
    ),
    ...Object.entries(draft.typeLabels),
  ]) {
    if (value.trim()) typeLabels[key] = value.trim();
  }

  return {
    value_tracking_enabled: draft.valueTracking,
    tax_handling: draft.taxHandling,
    default_tax_rate: toString(draft.defaultTaxRate).trim() || null,
    require_partner_tax_id: draft.requireTaxId,
    // Requiring a price on a form that shows none would leave unsaveable
    // documents, so turning value tracking off drops the requirement.
    require_unit_price: draft.requireUnitPrice,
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

/** The screen's fields by group, the update they make, and whether it differs
 * from the saved profile. */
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
  const [groups, setGroups] = useState(EMPTY);

  const group = <K extends keyof DraftGroups>(
    name: K,
  ): DraftGroup<DraftGroups[K]> => ({
    values: groups[name],
    change: (part) =>
      setGroups((held) => ({ ...held, [name]: { ...held[name], ...part } })),
  });

  const syncLocalState = useCallback((p: DocumentProfile) => {
    setSelectedPreset(p.name ?? "");
    setGroups(groupsOf(p));
  }, []);

  useEffect(() => {
    if (!profile || profileSyncedRef.current) return;
    profileSyncedRef.current = true;
    syncLocalState(profile);
    setSynced(true);
  }, [profile, syncLocalState]);

  // What Save sends; `isDirty` offers Save and arms the leave question.
  const draft = draftOf(groups);
  const isDirty = synced && !!profile && draftDiffers(draft, profile);
  const update = buildProfileUpdate(draft, profile?.type_labels);
  const splitsSeries =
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
    pricing: group("pricing"),
    numbering: {
      ...group("numbering"),
      splitsSeries,
      receiptSequenceFormat: sequenceFormats?.IN,
    },
    approvals: group("approvals"),
    rules: group("rules"),
    update,
    isDirty,
    syncLocalState,
  };
}
