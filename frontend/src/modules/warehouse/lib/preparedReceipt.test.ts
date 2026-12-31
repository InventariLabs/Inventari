// @vitest-environment node
import { describe, expect, it } from "vitest";
import { warehouseDocument } from "@/test/factories/documents";
import {
  awaitsAPerson,
  lineHasNoProduct,
  preparedReceiptDialog,
} from "./preparedReceipt";

const t = (key: string) => key;
const prepared = (status: "DRAFT" | "PENDING_APPROVAL" | "CONFIRMED") =>
  warehouseDocument({ created_by_assistant: true, status });

describe("a receipt an assistant prepared", () => {
  it("waits for a person until somebody has approved it", () => {
    expect(awaitsAPerson(prepared("DRAFT"))).toBe(true);
    expect(awaitsAPerson(prepared("PENDING_APPROVAL"))).toBe(true);
    expect(awaitsAPerson(prepared("CONFIRMED"))).toBe(false);
    expect(awaitsAPerson(warehouseDocument({ status: "DRAFT" }))).toBe(false);
  });

  it("names a line without a product, not one that names a record", () => {
    expect(lineHasNoProduct({ product_template_id: null, item_id: null })).toBe(
      true,
    );
    expect(lineHasNoProduct({ product_template_id: null, item_id: "i1" })).toBe(
      false,
    );
  });

  it("asks to approve or reject it, and keeps the ordinary words elsewhere", () => {
    const words = (
      action: "confirm" | "cancel" | "delete",
      sendsOn = false,
      doc = prepared("DRAFT"),
    ) => preparedReceiptDialog(action, doc, sendsOn, t)?.title;
    expect(words("confirm")).toBe("warehouse:preparedReceipt.approveTitle");
    expect(words("cancel")).toBe("warehouse:preparedReceipt.rejectTitle");
    expect(words("confirm", true)).toBeUndefined();
    expect(words("delete")).toBeUndefined();
    expect(words("cancel", false, warehouseDocument())).toBeUndefined();
  });
});
