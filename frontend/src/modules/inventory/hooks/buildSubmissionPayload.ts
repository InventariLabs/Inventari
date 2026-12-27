import type { FieldDefinition, ItemCreate } from "@/types";

/**
 * Identity fields the API never takes as `null`. The form requires them, so an empty
 * one is an upstream bug, not a clear.
 */
const NEVER_CLEARED = new Set(["name", "quantity", "location_id", "metadata"]);

export function buildSubmissionPayload(
  formData: Record<string, unknown>,
  fieldDefinitions: FieldDefinition[],
  /**
   * Whether an existing record is edited: an empty optional field means "never filled"
   * on create but "emptied on purpose" on update, so the key cannot just be dropped.
   */
  mode: "create" | "update" = "create",
): Partial<ItemCreate> {
  const submission: Record<string, unknown> = { ...formData };

  const quantityNum = submission.quantity ? Number(submission.quantity) : 0;
  submission.quantity = quantityNum || 0;

  // The form's weight is one unit's; the API keeps it on the template and computes the
  // line total (ADR-015).
  const unitWeight = submission.weight ? Number(submission.weight) : null;
  delete submission.weight;
  if (unitWeight !== null && !isNaN(unitWeight)) {
    submission.weight_value = unitWeight;
  } else if (mode === "update") {
    // No weight, no weight unit.
    submission.weight_value = null;
    submission.weight_uom_id = null;
  } else {
    delete submission.weight_uom_id;
  }

  if (submission.purchase_price)
    submission.purchase_price = Number(submission.purchase_price);

  // An edit sends no currency, or the server would think a newly typed price is still
  // in the old one. It keeps the stored currency for an untouched price and moves a
  // restated one to the organization's.
  if (mode === "update") delete submission.currency;

  Object.keys(submission).forEach((key) => {
    const value = submission[key];
    // `undefined`: the form lacks the field, so nothing was emptied.
    if (value === undefined) {
      delete submission[key];
      return;
    }
    if (value !== "" && value !== null) return;
    if (mode === "update" && !NEVER_CLEARED.has(key)) {
      submission[key] = null;
    } else {
      delete submission[key];
    }
  });

  fieldDefinitions
    .filter((f) => f.is_custom === false)
    .forEach((field) => {
      // A hidden field leaves the payload and the record keeps its value. Except
      // barcode on create: quick-add has no input for it, only `?barcode=` from a scan.
      // Other hidden fields are seeded by memory and defaults, which hiding may drop.
      const handedOnCreate =
        mode === "create" &&
        field.key === "barcode" &&
        typeof submission.barcode === "string" &&
        submission.barcode !== "";
      if (!field.visible && !handedOnCreate) {
        delete submission[field.key];
        // The unit weight travels under a different name than its field.
        if (field.key === "weight") {
          delete submission.weight_value;
          delete submission.weight_uom_id;
        }
      }
    });

  if (submission.metadata) {
    const hiddenCustomKeys = new Set(
      fieldDefinitions
        .filter((f) => !f.visible && f.is_custom !== false)
        .map((f) => f.key),
    );

    const meta = submission.metadata as Record<string, unknown>;
    submission.metadata = Object.fromEntries(
      Object.entries(meta).filter(([key]) => !hiddenCustomKeys.has(key)),
    );

    if (
      Object.keys(submission.metadata as Record<string, unknown>).length === 0
    ) {
      delete submission.metadata;
    }
  }

  delete submission.uom;
  delete submission.template;

  return submission as Partial<ItemCreate>;
}
