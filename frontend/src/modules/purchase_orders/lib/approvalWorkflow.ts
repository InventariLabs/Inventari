/**
 * The workflow builder, opened on a new purchase-order workflow.
 *
 * The one place the orders screens send a reader who has to add the approval
 * workflow an order waits on: the refusal toast, the settings warning that
 * names the missing piece, and the confirmation that would be refused.
 */
export const NEW_PO_WORKFLOW_PATH =
  "/approvals/workflows?new=1&target=purchase_order";
