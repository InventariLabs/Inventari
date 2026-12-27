/**
 * Sheet for adding storage locations.
 *
 * 1. Zone: pick an existing location or type a new name
 * 2. Location name and a preview of the tracked fields; can be saved here
 * 3. Optional: choose the tracked fields
 *
 * With no locations of its own yet, the organization gets it full-screen. Escape, the
 * cross and the backdrop are one exit: a step holding typed data asks first, an empty
 * one closes at once.
 */
import { useState, useRef, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { X, ChevronLeft, Loader2, Check } from "lucide-react";
import { FieldDefinition } from "@/types";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { Button } from "@/components/ui/Button";
import { useFieldBuilderCommit } from "@/components/ui/FieldBuilder";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Sheet, SheetBody, SheetFooter } from "@/components/ui/Sheet";
import {
  useLocationOffer,
  useLocationsById,
  useAsksBeforeClosing,
} from "@/module-sdk";
import { useExistingLocations } from "@/modules/shared/hooks/useExistingLocations";
import { useStorageTypes } from "@/modules/shared/hooks/useStorages";
import { useCreateStorageHierarchy } from "@/modules/shared/hooks/useStorageMutations";
import { Step, StepContent } from "./StorageWizardStepContent";
import { defaultTrackingFieldsForLocation } from "@/modules/spaces/utils/defaultTrackingFields";
import {
  nameAfterChip,
  useWizardSuggestions,
} from "@/modules/shared/hooks/useWizardSuggestions";

interface StorageWizardProps {
  isOpen: boolean;
  onClose: () => void;
  /** Pre-select a zone — used by contextual "+ Add here" button in zone view */
  preselectedParentId?: string;
}

/** Wizard step titles; extracted to keep the component within the lint line budget. */
function useWizardStepTitles(parentLabel: string | null) {
  const { t } = useTranslation(["locations", "common"]);
  return [
    t("onboarding.step1Title"),
    parentLabel
      ? `${t("onboarding.step2Title")} — ${parentLabel}`
      : t("onboarding.step2Title"),
    t("onboarding.step3Title"),
  ];
}

/**
 * Focuses the step's name field, and again when the first-run layout replaces the sheet
 * once the counts are in, since the focused field goes with it.
 */
function useWizardStepFocus(
  step: Step,
  isFirstRun: boolean,
  parentInputRef: React.RefObject<HTMLInputElement>,
  locationInputRef: React.RefObject<HTMLInputElement>,
) {
  useEffect(() => {
    if (step === 3) return;
    const field = step === 1 ? parentInputRef : locationInputRef;
    const timer = setTimeout(() => field.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [step, isFirstRun, parentInputRef, locationInputRef]);
}

/** The width the first run's title, fields and button share. */
const FIRST_RUN_COLUMN = "mx-auto w-full max-w-lg";

interface WizardHeaderProps {
  step: Step;
  title: string;
  /** The first run fills the screen, so its chrome keeps to a centred column. */
  firstRun: boolean;
  canGoBack: boolean;
  backLabel: string;
  closeLabel: string;
  onBack: () => void;
  onClose: () => void;
}

/** The sheet's title row: the way back a step, the step's title, and the exit. */
function WizardHeader({
  step,
  title,
  firstRun,
  canGoBack,
  backLabel,
  closeLabel,
  onBack,
  onClose,
}: WizardHeaderProps) {
  const iconSize = firstRun ? 20 : 18;
  return (
    <div
      className={cn(
        "flex-shrink-0",
        firstRun ? "px-5 pt-4 pb-3 border-b border-border" : "px-5 pb-3",
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between gap-3",
          firstRun && FIRST_RUN_COLUMN,
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          {canGoBack && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label={backLabel}
            >
              <ChevronLeft size={iconSize} />
            </Button>
          )}
          <div className="row-name">
            {firstRun ? (
              <p className="text-base md:text-lg font-semibold text-on">
                {title}
              </p>
            ) : (
              <h2 className="font-semibold text-on text-base leading-tight">
                {title}
              </h2>
            )}
            <div
              className={cn(
                "flex gap-1.5 w-full",
                firstRun ? "mt-1" : "mt-1.5",
              )}
            >
              {[1, 2, 3].map((s) => (
                <div
                  key={s}
                  className={`h-1.5 flex-1 rounded-full transition-all ${
                    s <= step ? "bg-primary-500" : "bg-surface-inset"
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={closeLabel}
        >
          <X size={iconSize} />
        </Button>
      </div>
    </div>
  );
}

/** Resets the wizard to its opening state; extracted for the lint line budget. */
function useWizardResetOnOpen(
  isOpen: boolean,
  preselectedParentId: string | undefined,
  setStep: (s: Step) => void,
  setParentId: (id: string | null) => void,
) {
  useEffect(() => {
    if (!isOpen) return;
    if (preselectedParentId) {
      setStep(2);
      setParentId(preselectedParentId);
    } else {
      setStep(1);
    }
  }, [isOpen, preselectedParentId, setStep, setParentId]);
}

/** The wizard's answers, as the question "is there anything to lose?" sees them. */
interface WizardDraft {
  preselectedParentId?: string;
  parentId: string | null;
  parentName: string;
  locationName: string;
  selectedFields: string[] | null;
  customFields: FieldDefinition[];
  labelCode: string;
  description: string;
  storageTypeId: string | null;
}

/**
 * Whether a step holds something the reader entered. A preselected parent ("+ Add
 * here") does not count: until they type there is nothing to lose.
 */
function hasStepData({
  preselectedParentId,
  parentId,
  parentName,
  locationName,
  selectedFields,
  customFields,
  labelCode,
  description,
  storageTypeId,
}: WizardDraft): boolean {
  return (
    parentName.trim().length > 0 ||
    (parentId !== null && parentId !== preselectedParentId) ||
    locationName.trim().length > 0 ||
    selectedFields !== null ||
    customFields.length > 0 ||
    labelCode.trim().length > 0 ||
    description.trim().length > 0 ||
    storageTypeId !== null
  );
}

/**
 * What step 1 needs: how many places there are, and the names at the two levels the
 * suggestions are checked against. Either read failing is a failed load, never a
 * shorter list.
 */
function useWizardParents(parentId: string | null) {
  const offer = useLocationOffer({ purpose: "general" });
  const existing = useExistingLocations(parentId);
  const failed = offer.isError || existing.isError;
  return {
    offer,
    existing,
    error: failed ? (offer.error ?? existing.error) : null,
    refetch: () => {
      offer.refetch();
      existing.refetch();
    },
  };
}

/**
 * Whether the organization has nothing of its own yet: a flat list, because every
 * organization gets a default top-level location. False until both counts are in and
 * after a failed read, so the full-screen layout does not flash at an organization that
 * already has a structure.
 */
function useWizardFirstRun(
  total: number | undefined,
  topLevelTotal: number | undefined,
  failed: boolean,
): boolean {
  if (total === undefined || topLevelTotal === undefined || failed)
    return false;
  return total <= topLevelTotal;
}

export default function StorageWizard({
  isOpen,
  onClose,
  preselectedParentId,
}: StorageWizardProps) {
  const { t } = useTranslation(["locations", "common"]);

  const [step, setStep] = useState<Step>(preselectedParentId ? 2 : 1);
  const [parentId, setParentId] = useState<string | null>(
    preselectedParentId ?? null,
  );
  const [parentName, setParentName] = useState("");
  const [locationName, setLocationName] = useState("");
  /** null: use the defaults; array: the user customised the fields in step 3. */
  const [selectedFields, setSelectedFields] = useState<string[] | null>(null);
  const [customFields, setCustomFields] = useState<FieldDefinition[]>([]);
  const fieldBuilder = useFieldBuilderCommit(customFields);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [labelCode, setLabelCode] = useState("");
  const [description, setDescription] = useState("");
  const [storageTypeId, setStorageTypeId] = useState<string | null>(null);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const parentInputRef = useRef<HTMLInputElement>(null);
  const locationInputRef = useRef<HTMLInputElement>(null);

  // Any location can hold another (ADR-018), so step 1 offers all of them, in the scope
  // of the list the wizard was opened from (without module-owned ones while module data
  // is hidden). The picker searches on the server; the wizard needs only the count, the
  // chosen parent and the names at the two levels its suggestions are checked against.
  const {
    offer,
    existing,
    error: storagesError,
    refetch: refetchStorages,
  } = useWizardParents(parentId);
  const hasParents = (offer.total ?? 0) > 0;
  const named = useLocationsById(parentId ? [parentId] : []);
  const {
    data: storageTypes = [],
    error: typesError,
    refetch: refetchTypes,
  } = useStorageTypes();

  const selectedParent = named.byId.get(parentId ?? "");
  const { locationSuggestions, filteredParentSuggestions, examples } =
    useWizardSuggestions(existing.rows, selectedParent);

  const isFirstRun =
    useWizardFirstRun(offer.total, existing.topLevelTotal, !!storagesError) &&
    !preselectedParentId;
  const parentLabel = selectedParent?.name ?? (parentName.trim() || null);
  const canProceedStep1 = parentId !== null || parentName.trim().length > 0;
  // A new name in step 1 is itself the location to create. With an existing parent a
  // leaf is required, or the wizard would report success for creating nothing.
  const canProceedStep2 = parentId === null || locationName.trim().length > 0;

  // The user's choice or the neutral defaults; vertical fields come from the category.
  const effectiveFields = useMemo(
    () => selectedFields ?? [...defaultTrackingFieldsForLocation(locationName)],
    [selectedFields, locationName],
  );

  useWizardResetOnOpen(isOpen, preselectedParentId, setStep, setParentId);

  useWizardStepFocus(step, isFirstRun, parentInputRef, locationInputRef);

  const hierarchyMutation = useCreateStorageHierarchy();

  // The type seeds the tracked fields; the user can still change them.
  const handleStorageTypeChange = (typeId: string) => {
    setStorageTypeId(typeId || null);
    const type = storageTypes.find((st) => st.id === typeId);
    if (type?.context_schema && type.context_schema.length > 0) {
      setSelectedFields(type.context_schema);
    }
  };

  const buildHierarchyData = (fieldDefinitions: FieldDefinition[]) => ({
    // Without a leaf the chain ends at the step 1 location, so one place does not need
    // a second one inside it (ADR-018).
    steps: [
      parentId ? { id: parentId } : { name: parentName.trim() },
      ...(locationName.trim() ? [{ name: locationName.trim() }] : []),
    ],
    context_schema: effectiveFields,
    field_definitions:
      fieldDefinitions.length > 0 ? fieldDefinitions : undefined,
    short_code: labelCode.trim() || undefined,
    description: description.trim() || undefined,
    location_type_id: storageTypeId ?? undefined,
  });

  const submitHierarchy = () => {
    // A field typed into the builder but not confirmed joins the list, or the creation
    // waits for the user to finish it.
    const fieldDefinitions = fieldBuilder.commit();
    if (!fieldDefinitions) return;
    hierarchyMutation.mutate(buildHierarchyData(fieldDefinitions), {
      onSuccess: () => {
        toast.success(t("messages.storageCreated"));
        handleClose();
      },
      onError: (error: unknown) => {
        toast.error(extractApiError(error, t("errors.createFailed")));
      },
    });
  };

  const resetForm = () => {
    setStep(preselectedParentId ? 2 : 1);
    setParentId(preselectedParentId ?? null);
    setParentName("");
    setLocationName("");
    setSelectedFields(null);
    setCustomFields([]);
    setLabelCode("");
    setDescription("");
    setStorageTypeId(null);
    setShowAdvanced(false);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const stepHasData = hasStepData({
    preselectedParentId,
    parentId,
    parentName,
    locationName,
    selectedFields,
    customFields,
    labelCode,
    description,
    storageTypeId,
  });

  useAsksBeforeClosing(stepHasData);

  /** Every exit (Escape, the cross, the backdrop) comes through here. */
  const requestClose = () => {
    if (stepHasData) {
      setDiscardConfirmOpen(true);
      return;
    }
    handleClose();
  };

  const goNext = () => {
    if (step === 1 && canProceedStep1) setStep(2);
    else if (step === 2 && canProceedStep2) submitHierarchy();
    else if (step === 3) submitHierarchy();
  };

  const goBack = () => {
    if (step === 2 && !preselectedParentId) {
      setLocationName("");
      setSelectedFields(null);
      setStep(1);
    } else if (step === 3) setStep(2);
  };

  const stepTitles = useWizardStepTitles(parentLabel);
  const column = cn(isFirstRun && FIRST_RUN_COLUMN);

  // Names are unique among siblings only. Compartment names repeat between cabinets by
  // design; a second top-level "Fridge" is easy to make by accident, so warn about
  // those.
  const nameStandsAtTop = existing.rows.some(
    (row) =>
      !row.parent_id &&
      !(row.settings as { archived?: boolean } | null)?.archived &&
      row.name.toLowerCase() === locationName.trim().toLowerCase(),
  );

  if (!isOpen) return null;

  const isDisabled =
    (step === 1 && !canProceedStep1) ||
    (step === 2 && !canProceedStep2) ||
    hierarchyMutation.isPending;

  const stepContent = (
    <StepContent
      step={step}
      parentId={parentId}
      parentName={parentName}
      locationName={locationName}
      nameStandsAtTop={nameStandsAtTop}
      selectedFields={selectedFields}
      effectiveFields={effectiveFields}
      customFields={customFields}
      fieldBuilderRef={fieldBuilder.ref}
      hasParents={hasParents}
      filteredParentSuggestions={filteredParentSuggestions}
      locationSuggestions={locationSuggestions}
      examples={examples}
      parentInputRef={parentInputRef}
      locationInputRef={locationInputRef}
      showAdvanced={showAdvanced}
      labelCode={labelCode}
      description={description}
      storageTypes={storageTypes}
      parentsError={storagesError}
      onRetryParents={refetchStorages}
      typesError={typesError}
      onRetryTypes={() => void refetchTypes()}
      storageTypeId={storageTypeId}
      onStorageTypeChange={handleStorageTypeChange}
      onSelectParent={(id) => {
        setParentId(id);
        setParentName("");
        setLocationName("");
        setSelectedFields(null);
        setStep(2);
      }}
      onParentChip={(name) => {
        setParentId(null);
        setParentName(
          nameAfterChip(parentName, name, filteredParentSuggestions),
        );
        setLocationName("");
        setSelectedFields(null);
        setStep(2);
      }}
      onParentNameChange={(v) => {
        setParentName(v);
        setParentId(null);
      }}
      onLocationNameChange={(v) => {
        setLocationName(v);
        setSelectedFields(null);
      }}
      onLocationChip={(v) => {
        setLocationName(nameAfterChip(locationName, v, locationSuggestions));
        setSelectedFields(null);
      }}
      onFieldsChange={setSelectedFields}
      onCustomFieldsChange={setCustomFields}
      onCustomize={() => setStep(3)}
      onToggleAdvanced={() => setShowAdvanced(!showAdvanced)}
      onLabelCodeChange={setLabelCode}
      onDescriptionChange={setDescription}
      t={t}
    />
  );

  const footer = (
    <Button disabled={isDisabled} onClick={goNext} className="w-full">
      {hierarchyMutation.isPending ? (
        <Loader2 size={20} className="animate-spin" />
      ) : step === 2 || step === 3 ? (
        <>
          <Check size={20} /> {t("onboarding.done")}
        </>
      ) : (
        t("onboarding.next")
      )}
    </Button>
  );

  return (
    <Sheet
      open
      onClose={requestClose}
      zIndex="fullscreen"
      maxWidth="lg"
      backdropOpacity={50}
      // First run takes the whole screen; otherwise a bottom sheet on a phone and a
      // centred dialog above `sm`.
      fullBleed={isFirstRun}
      aria-label={t("wizard.title")}
    >
      {!isFirstRun && (
        <>
          {/* drag handle — mobile only */}
          <div className="flex justify-center pt-3 pb-1 flex-shrink-0 sm:hidden">
            <div className="w-10 h-1 rounded-full bg-surface-inset" />
          </div>
          <div className="hidden sm:block pt-5 flex-shrink-0" />
        </>
      )}

      <WizardHeader
        step={step}
        title={stepTitles[step - 1]}
        firstRun={isFirstRun}
        canGoBack={step > 1 && !preselectedParentId}
        backLabel={t("onboarding.back", { defaultValue: "Back" })}
        closeLabel={t("common:a11y.close")}
        onBack={goBack}
        onClose={requestClose}
      />

      <SheetBody className={isFirstRun ? "px-5 py-6" : "px-5"}>
        <div className={column}>{stepContent}</div>
      </SheetBody>

      <SheetFooter>
        <div className={column}>{footer}</div>
      </SheetFooter>

      <ConfirmDialog
        open={discardConfirmOpen}
        zIndex="fullscreen"
        variant="danger"
        title={t("wizard.discardTitle")}
        message={t("wizard.discardMessage")}
        confirmLabel={t("wizard.discardConfirm")}
        cancelLabel={t("wizard.discardCancel")}
        onConfirm={() => {
          setDiscardConfirmOpen(false);
          handleClose();
        }}
        onCancel={() => setDiscardConfirmOpen(false)}
      />
    </Sheet>
  );
}
