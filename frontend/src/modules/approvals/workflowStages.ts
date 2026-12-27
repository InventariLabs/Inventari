import type { StageDefinition } from "@/modules/approvals/api/approvals";

/**
 * A stage as edited: `open` is an explicit choice, since on the wire an empty
 * approver list means anyone with the grant decides.
 */
export interface StageDraft {
  order: number;
  label: string;
  approver_user_ids: string[];
  open: boolean;
}

export function toStageDraft(stage: StageDefinition): StageDraft {
  const approvers = stage.approver_user_ids ?? [];
  return {
    order: stage.order,
    label: stage.label,
    approver_user_ids: approvers,
    open: approvers.length === 0,
  };
}

export function toStageDefinition(draft: StageDraft): StageDefinition {
  return {
    order: draft.order,
    label: draft.label,
    approver_user_ids: draft.open ? [] : draft.approver_user_ids,
  };
}

/** Whether somebody decides the stage: anyone with the grant, or a named person. */
export function stageNamesSomebody(draft: StageDraft): boolean {
  return draft.open || draft.approver_user_ids.length > 0;
}

/** A cleared label reads as the order, as in the server's refusals. */
export function stageName(stage: Pick<StageDefinition, "order" | "label">) {
  return stage.label?.trim() || `#${stage.order}`;
}
