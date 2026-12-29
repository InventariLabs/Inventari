import {
  useCallback,
  useMemo,
  useState,
  useEffect,
  type FormEvent,
} from "react";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { CircleHelp, Info, Plus } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  WorkflowSwitchOffDialog,
  type SwitchOffMode,
} from "@/modules/approvals/components/WorkflowSwitchOffDialog";
import { DynamicIcon } from "@/components/ui/DynamicIcon";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useFormGuard } from "@/hooks/useFormGuard";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import { ApprovalWorkflowEditor } from "@/modules/approvals/components/ApprovalWorkflowEditor";
import { WorkflowCard } from "@/modules/approvals/components/WorkflowCard";
import type { FlowPeople } from "@/modules/approvals/components/WorkflowFlow";
import { WorkflowActivationDialog } from "@/modules/approvals/components/WorkflowActivationDialog";
import { RequesterScopeField } from "@/modules/approvals/components/RequesterScopeField";
import {
  requesterScopeNamesSomebody,
  type RequesterScope,
} from "@/modules/approvals/workflowRequesters";
import { STAGE_UNSOLVABLE_CODE } from "@/modules/approvals/api/approvals";
import {
  useCanConfigureWorkflows,
  useCanReadWorkflows,
} from "@/modules/approvals/hooks/useApprovalPermissions";
import {
  useOpenStageDeciderCount,
  useOrgMembers,
} from "@/modules/approvals/hooks/useOrgMembers";
import { useEveryApprovalRequest } from "@/modules/approvals/hooks/useApprovalRequests";
import { OPEN_APPROVAL_STATES } from "@/modules/approvals/approvalStates";
import { useHasPermission } from "@/hooks/useHasPermission";
import {
  useApprovalWorkflows,
  useCreateWorkflow,
  useDeleteWorkflow,
  useUpdateWorkflow,
} from "@/modules/approvals/hooks/useApprovalWorkflows";
import type {
  ApprovalWorkflow,
  WorkflowCreateInput,
} from "@/modules/approvals/api/approvals";
import {
  stageNamesSomebody,
  toStageDefinition,
  toStageDraft,
  type StageDraft,
} from "@/modules/approvals/workflowStages";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useOfferedTargetTypes } from "@/modules/approvals/targetTypes";
import { useQueuedSearchParams, PageActions } from "@/module-sdk";

/** The suggested stage label is translated; the user can edit it. */
function emptyStages(t: TFunction): StageDraft[] {
  return [
    {
      order: 1,
      label: t("workflows.defaultStageLabel"),
      approver_user_ids: [],
      open: false,
    },
  ];
}

interface WorkflowFormCardProps {
  editing: boolean;
  targetType: string;
  name: string;
  stages: StageDraft[];
  requesterScope: RequesterScope | null;
  isSaving: boolean;
  onTargetTypeChange: (value: string) => void;
  onNameChange: (value: string) => void;
  onRequesterScopeChange: (scope: RequesterScope) => void;
  onStagesChange: (stages: StageDraft[]) => void;
  onSubmit: (e?: FormEvent) => void;
  onCancel: () => void;
}

/** The create/edit form owns the draft; the page owns the list. */
function WorkflowFormCard({
  editing,
  targetType,
  name,
  stages,
  requesterScope,
  isSaving,
  onTargetTypeChange,
  onNameChange,
  onRequesterScopeChange,
  onStagesChange,
  onSubmit,
  onCancel,
}: WorkflowFormCardProps) {
  const { t } = useTranslation(["approvals", "common"]);
  const offeredTargets = useOfferedTargetTypes();
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {editing ? t("workflows.edit") : t("workflows.create")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          {!editing && offeredTargets.length > 0 && (
            <Select
              label={t("workflows.targetType")}
              value={targetType}
              onChange={onTargetTypeChange}
              options={offeredTargets.map((id) => ({
                id,
                name: t(`workflows.targetType_${id}`),
              }))}
            />
          )}
          {/* No module on raises requests, so there is no target to pick. */}
          {!editing && offeredTargets.length === 0 && (
            <p role="status" className="text-sm text-on-secondary">
              {t("workflows.noTargetTypes")}
            </p>
          )}
          <Input
            data-testid="workflow-name-input"
            label={t("workflows.name")}
            placeholder={t("workflows.namePlaceholder")}
            value={name}
            maxLength={200}
            onChange={(e) => onNameChange(e.target.value)}
            aria-required
            // An edit opens filled, so an empty name was cleared on purpose and needs a
            // reason; a new form stays quiet.
            error={
              editing && !name.trim() ? t("workflows.nameRequired") : undefined
            }
          />
          <RequesterScopeField
            value={requesterScope}
            onChange={onRequesterScopeChange}
          />
          {/* A silent document profile means every confirmed document is held;
          configured thresholds or types stay the filter. Styled as the page
          tip, since grey inset reads as disabled. */}
          {targetType === "document" && (
            <p
              data-testid="workflow-gates-documents"
              className="flex items-start gap-2 rounded-lg border border-primary-200 bg-primary-50/50 p-3 text-xs text-on-secondary"
            >
              <Info size={14} className="mt-0.5 shrink-0 text-primary-700" />
              <span>{t("workflows.gatesDocuments")}</span>
            </p>
          )}
          {!editing && (
            <p className="text-xs text-on-muted">{t("workflows.savedOff")}</p>
          )}
          <ApprovalWorkflowEditor stages={stages} onChange={onStagesChange} />
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="outline" onClick={onCancel}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              data-testid="workflow-submit-btn"
              variant="primary"
              type="submit"
              isLoading={isSaving}
              disabled={
                (!editing && !offeredTargets.includes(targetType)) ||
                !name.trim() ||
                stages.length === 0 ||
                !stages.every(stageNamesSomebody) ||
                !requesterScopeNamesSomebody(requesterScope)
              }
            >
              {editing ? t("workflows.saveChanges") : t("workflows.create")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** Who the flows name and count, and what waits in them. */
function useFlowPeople() {
  const membersQuery = useOrgMembers();
  const members = membersQuery.data;
  const byId = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members ?? []) map.set(m.id, m.full_name || m.email);
    return map;
  }, [members]);
  const openCount = useOpenStageDeciderCount(useCanReadWorkflows());
  // Without the read grant the list holds only the reader's own and their turns,
  // which would read as the whole queue.
  const readsAll = useHasPermission("approvals:read");
  const openQuery = useEveryApprovalRequest(
    { status: OPEN_APPROVAL_STATES },
    readsAll,
  );
  const open = openQuery.data;
  const waiting = useMemo(() => {
    const byWorkflow = new Map<string, Map<number, number>>();
    for (const r of readsAll ? (open ?? []) : []) {
      const stages = byWorkflow.get(r.workflow_id) ?? new Map<number, number>();
      stages.set(r.current_stage, (stages.get(r.current_stage) ?? 0) + 1);
      byWorkflow.set(r.workflow_id, stages);
    }
    return byWorkflow;
  }, [open, readsAll]);
  const namesOf = useCallback(
    (ids: readonly string[]) =>
      ids
        .map((id) => byId.get(id))
        .filter(Boolean)
        .join(", "),
    [byId],
  );
  const failed = [membersQuery, openQuery].find((query) => query.isError);
  return {
    peopleOf: (workflowId: string): FlowPeople => ({
      namesOf,
      openCount,
      waiting: waiting.get(workflowId) ?? new Map(),
    }),
    // A missing name is a count and a missing badge reads as "nothing waits",
    // so either failed read is said.
    readError: failed?.error ?? null,
    retryRead: () => void failed?.refetch(),
  };
}

/**
 * `?new=1` (with `&target=`) from a missing-workflow warning opens the form;
 * a non-configurer only has it consumed.
 */
function useOpenCreateFromLink(
  canConfigure: boolean,
  resetForm: () => void,
  setTargetType: (target: string) => void,
  setShowCreate: (open: boolean) => void,
) {
  const [searchParams, writeParams] = useQueuedSearchParams();
  const offeredTargets = useOfferedTargetTypes();
  useEffect(() => {
    if (searchParams.get("new") !== "1") return;
    if (canConfigure) {
      const target = searchParams.get("target") ?? "";
      resetForm();
      if (offeredTargets.includes(target)) {
        setTargetType(target);
      }
      setShowCreate(true);
    }
    writeParams((next) => {
      next.delete("new");
      next.delete("target");
    });
  }, [
    searchParams,
    writeParams,
    offeredTargets,
    canConfigure,
    resetForm,
    setTargetType,
    setShowCreate,
  ]);
}

export default function WorkflowSettingsPage() {
  const { t } = useTranslation(["approvals", "common"]);
  const { setHeader } = useModulePageHeader();
  const {
    data: workflows,
    isLoading,
    isError,
    error,
    refetch,
  } = useApprovalWorkflows();
  // Without approvals:read the list is a filtered empty 200; the page says which
  // case it is.
  const canRead = useCanReadWorkflows();
  const canConfigure = useCanConfigureWorkflows();
  const createWorkflow = useCreateWorkflow();
  const updateWorkflow = useUpdateWorkflow();
  const deleteWorkflow = useDeleteWorkflow();
  const navigate = useNavigate();
  const { peopleOf, readError, retryRead } = useFlowPeople();
  const [showTip, setShowTip] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  // The workflow to switch off and how; both ask first, naming what waits.
  const [switchOff, setSwitchOff] = useState<{
    workflow: ApprovalWorkflow;
    mode: SwitchOffMode;
  } | null>(null);
  // Switching on goes through a dialog that says what the workflow will hold.
  const [activationTarget, setActivationTarget] =
    useState<ApprovalWorkflow | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Only switched-on modules' targets; a new workflow starts on the first.
  const firstTarget = useOfferedTargetTypes()[0] ?? "";
  const [formTargetType, setFormTargetType] = useState(firstTarget);
  const [formName, setFormName] = useState("");
  const [formStages, setFormStages] = useState<StageDraft[]>(() =>
    emptyStages(t),
  );
  // No default: whose submissions a workflow holds is chosen, never implied.
  const [formRequesters, setFormRequesters] = useState<RequesterScope | null>(
    null,
  );
  const [isSaving, setIsSaving] = useState(false);
  // The server's refusal for an undecidable stage, held until the user consents.
  const [consentPrompt, setConsentPrompt] = useState<{
    message: string;
  } | null>(null);

  // Unsaved-input guard: the form is on the page, so a tab click would drop it.
  // The snapshot is taken at open, so seeded values are not the reader's work.
  const formDraft = useMemo(
    () =>
      JSON.stringify({ formTargetType, formName, formStages, formRequesters }),
    [formTargetType, formName, formStages, formRequesters],
  );
  const [openedDraft, setOpenedDraft] = useState<string | null>(null);
  useEffect(() => {
    if (!showCreate) {
      setOpenedDraft(null);
      return;
    }
    setOpenedDraft((prev) => prev ?? formDraft);
  }, [showCreate, formDraft]);
  useFormGuard(
    showCreate && openedDraft !== null && openedDraft !== formDraft,
    t("approvals:workflows.guardName"),
  );

  // Memoised for the header effect; depends on `t` for the stage label.
  const resetForm = useCallback(() => {
    setFormTargetType(firstTarget);
    setFormName("");
    setFormStages(emptyStages(t));
    setFormRequesters(null);
    setShowCreate(false);
    setEditingId(null);
  }, [t, firstTarget]);

  useOpenCreateFromLink(
    canConfigure,
    resetForm,
    setFormTargetType,
    setShowCreate,
  );

  const hasWorkflows = Boolean(workflows?.length);
  useEffect(() => {
    setHeader({
      title: t("approvals:workflows.title"),
      subtitle: t("approvals:workflows.subtitle"),
      // The one rule of this screen that surprises, behind a "?".
      statusBadge: hasWorkflows ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="rounded-full text-on-secondary"
          aria-label={t("common:a11y.whatIs", {
            field: t("approvals:workflows.selfApproveTopic"),
          })}
          aria-expanded={showTip}
          onClick={() => setShowTip((was) => !was)}
        >
          <CircleHelp size={16} aria-hidden="true" />
        </Button>
      ) : undefined,
      actions: canConfigure ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "new-workflow",
              role: "create",
              label: t("approvals:workflows.create"),
              icon: <Plus size={16} aria-hidden="true" />,
              onSelect: () => {
                resetForm();
                setShowCreate(true);
              },
            },
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, canConfigure, resetForm, hasWorkflows, showTip]);

  const handleSave = async (e?: FormEvent, allowUndecidable = false) => {
    e?.preventDefault();
    if (!formName.trim()) {
      toast.warning(t("workflows.nameRequired"));
      return;
    }
    if (!requesterScopeNamesSomebody(formRequesters)) return;
    if (!formStages.every(stageNamesSomebody)) return;
    const stages = formStages.map(toStageDefinition);
    setIsSaving(true);
    try {
      if (editingId) {
        await updateWorkflow.mutateAsync({
          id: editingId,
          data: {
            name: formName,
            stages,
            requester_scope: formRequesters,
            ...(allowUndecidable ? { allow_undecidable_stages: true } : {}),
          },
        });
        toast.success(t("workflows.updated"));
      } else {
        await createWorkflow.mutateAsync({
          // The contract types the target as a closed union; the picker only offers its members.
          target_type: formTargetType as WorkflowCreateInput["target_type"],
          name: formName,
          stages,
          requester_scope: formRequesters,
          ...(allowUndecidable ? { allow_undecidable_stages: true } : {}),
        });
        toast.success(t("workflows.created"));
      }
      resetForm();
    } catch (err: unknown) {
      const message = extractApiError(err, t("workflows.saveFailed"));
      // An undecidable stage offers to save anyway; matched by code, not the
      // translated sentence.
      if (
        !allowUndecidable &&
        extractApiErrorCode(err) === STAGE_UNSOLVABLE_CODE
      ) {
        setConsentPrompt({ message });
        return;
      }
      if (message.includes("duplicate")) {
        toast.error(t("workflows.duplicateTarget"));
      } else {
        toast.error(message);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (wf: ApprovalWorkflow) => {
    const outcome = await deleteWorkflow.mutateAsync(wf.id);
    // Close an editor open on the removed workflow (saving would 404); other drafts
    // stay.
    if (editingId === wf.id) resetForm();
    if (!outcome.archived) {
      toast.success(t("workflows.deleted"));
      return;
    }
    // Say where its requests went; the dashboard defaults to open ones.
    toast.success(t("workflows.archived", { count: outcome.requests_kept }), {
      action: {
        label: t("workflows.archivedShow"),
        onClick: () => navigate("/approvals?status="),
      },
    });
  };

  const handleDeactivate = async (wf: ApprovalWorkflow) => {
    await updateWorkflow.mutateAsync({ id: wf.id, data: { is_active: false } });
    toast.success(t("workflows.deactivated"));
  };

  // A rejection keeps the dialog open with the reason, so no toast here.
  const confirmSwitchOff = async () => {
    if (!switchOff) return;
    if (switchOff.mode === "delete") await handleDelete(switchOff.workflow);
    else await handleDeactivate(switchOff.workflow);
    setSwitchOff(null);
  };

  const startEdit = (wf: ApprovalWorkflow) => {
    setEditingId(wf.id);
    setFormTargetType(wf.target_type);
    setFormName(wf.name);
    setFormStages(wf.stages.map(toStageDraft));
    setFormRequesters(wf.requester_scope);
    setShowCreate(true);
  };

  // Both directions ask first.
  const handleToggleActive = (wf: ApprovalWorkflow) => {
    if (wf.is_active) setSwitchOff({ workflow: wf, mode: "deactivate" });
    else setActivationTarget(wf);
  };

  return (
    <div className="space-y-4 md:space-y-6">
      {/* A non-empty list otherwise shows no actions with no reason. */}
      {canRead && (
        <ReadOnlyNotice module="approvals" permission="approvals:configure" />
      )}
      {showTip && (
        <div className="flex items-start gap-2 rounded-lg border border-primary-200 bg-primary-50/50 p-3 text-xs text-on-secondary">
          <Info size={14} className="mt-0.5 shrink-0 text-primary-700" />
          <span>{t("workflows.selfApproveBanner")}</span>
        </div>
      )}
      {/* Without members every stage falls back to its role, which would read
      as the answer. */}
      {readError != null && (
        <InlineQueryError error={readError} onRetry={retryRead} />
      )}
      {isError ? (
        <QueryFailure error={error} onRetry={() => refetch()} />
      ) : isLoading ? (
        <div className="flex items-center justify-center py-12">
          <p className="text-on-muted">{t("common:messages.loading")}</p>
        </div>
      ) : !canRead ? (
        // The list is server-filtered to empty for this account: say permission, not
        // "nothing configured".
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <DynamicIcon
            name="Lock"
            size={48}
            className="text-on-muted/40 mb-4"
          />
          <h3 className="text-sm md:text-lg font-medium text-on">
            {t("workflows.emptyNoRead")}
          </h3>
          <p className="mt-1 max-w-md text-sm text-on-muted">
            {t("workflows.emptyNoReadHint")}
          </p>
        </div>
      ) : !workflows?.length && !showCreate ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <DynamicIcon
            name="CheckCheck"
            size={48}
            className="text-on-muted/40 mb-4"
          />
          <h3 className="text-sm md:text-lg font-medium text-on">
            {t("workflows.empty")}
          </h3>
          <p className="mt-1 max-w-md text-sm text-on-muted">
            {canConfigure
              ? t("workflows.emptyHint")
              : t("workflows.emptyHintReadOnly")}
          </p>
          {canConfigure && (
            <Button
              // Outline: the header already has the filled create.
              variant="outline"
              className="mt-4"
              leftIcon={<Plus size={16} />}
              onClick={() => {
                resetForm();
                setShowCreate(true);
              }}
            >
              {t("workflows.create")}
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {workflows?.map((wf) => (
            <WorkflowCard
              key={wf.id}
              workflow={wf}
              people={peopleOf(wf.id)}
              canConfigure={canConfigure}
              onToggleActive={handleToggleActive}
              onEdit={startEdit}
              onDelete={(wf) => setSwitchOff({ workflow: wf, mode: "delete" })}
            />
          ))}
        </div>
      )}

      {showCreate && (
        <WorkflowFormCard
          editing={!!editingId}
          targetType={formTargetType}
          name={formName}
          stages={formStages}
          requesterScope={formRequesters}
          isSaving={isSaving}
          onTargetTypeChange={setFormTargetType}
          onNameChange={setFormName}
          onRequesterScopeChange={setFormRequesters}
          onStagesChange={setFormStages}
          onSubmit={handleSave}
          onCancel={resetForm}
        />
      )}

      <WorkflowSwitchOffDialog
        workflow={switchOff?.workflow ?? null}
        mode={switchOff?.mode ?? "deactivate"}
        onConfirm={confirmSwitchOff}
        onCancel={() => setSwitchOff(null)}
      />

      <WorkflowActivationDialog
        workflow={activationTarget}
        onClose={() => setActivationTarget(null)}
      />

      {/* Consent point for saving a stage nobody could decide. */}
      <ConfirmDialog
        open={!!consentPrompt}
        title={t("workflows.undecidableTitle")}
        message={`${consentPrompt?.message ?? ""} ${t("workflows.undecidableHint")}`}
        confirmLabel={t("workflows.undecidableSave")}
        onConfirm={() => {
          setConsentPrompt(null);
          void handleSave(undefined, true);
        }}
        onCancel={() => setConsentPrompt(null)}
      />
    </div>
  );
}
