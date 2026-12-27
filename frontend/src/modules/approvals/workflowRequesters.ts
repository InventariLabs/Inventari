import type { TFunction } from "i18next";

import type { components } from "@/types/api-generated";
import type { ApprovalWorkflow } from "@/modules/approvals/api/approvals";
import { roleLabel } from "@/modules/approvals/roleLabels";

/** Whose submissions a workflow holds, as the form edits it. */
export type RequesterScope = components["schemas"]["RequesterScope"];

/** Everyone, or someone chosen; the server refuses "chosen" with nobody. */
export function requesterScopeNamesSomebody(
  scope: RequesterScope | null,
): scope is RequesterScope {
  if (scope === null) return false;
  return (
    scope.everyone ||
    (scope.user_ids ?? []).length > 0 ||
    (scope.role_ids ?? []).length > 0
  );
}

/**
 * "Documents submitted by: …", shared by card and dialog. Names come
 * server-resolved in `requesters`, as most readers cannot list roles; built-in
 * levels are translated.
 */
export function describeRequesters(
  t: TFunction,
  workflow: Pick<
    ApprovalWorkflow,
    "target_type" | "requester_scope" | "requesters"
  >,
): string {
  const names = workflow.requester_scope.everyone
    ? t("approvals:workflows.requesters.everyoneNames")
    : (workflow.requesters ?? [])
        .map((r) =>
          r.kind === "role" && r.is_system ? roleLabel(t, r.name) : r.name,
        )
        .join(", ");
  // One literal call per target type, so the catalogue check sees each key.
  switch (workflow.target_type) {
    case "document":
      return t("approvals:workflows.requesters.line_document", { names });
    case "purchase_order":
      return t("approvals:workflows.requesters.line_purchase_order", { names });
    case "equipment_checkout":
      return t("approvals:workflows.requesters.line_equipment_checkout", {
        names,
      });
    default:
      return t("approvals:workflows.requesters.line_other", { names });
  }
}
