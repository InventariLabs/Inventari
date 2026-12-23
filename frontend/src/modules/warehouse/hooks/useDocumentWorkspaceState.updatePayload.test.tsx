import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";

import { documentLine } from "@/test/factories/documents";
import { useDocumentWorkspaceState } from "./useDocumentWorkspaceState";
import type { WarehouseDocument } from "../types";
import { QueryWrapper } from "@/test/queryWrapper";

const renderWorkspace = <T,>(hook: () => T) =>
  renderHook(hook, { wrapper: QueryWrapper });

/**
 * The update payload spells "clear" as null, not as a key left out.
 *
 * The form turns an emptied input into an empty string, and the payload
 * builder turns that into null, since `undefined` would drop the key, and the
 * server reads an absent key as "leave it alone" (backend/AGENTS.md §2b).
 * Both halves are pinned: emptied means null, still-held means itself.
 */
const draft = (patch: Partial<WarehouseDocument>): WarehouseDocument =>
  ({
    id: "doc-1",
    type: "IN",
    status: "DRAFT",
    partner_id: "partner-1",
    source_location_id: null,
    target_location_id: "loc-1",
    scheduled_date: "2026-04-01",
    notes: "kept unless emptied",
    external_reference: "REF-1",
    lines: [],
    ...patch,
  }) as unknown as WarehouseDocument;

const render = (document: WarehouseDocument) =>
  renderWorkspace(() =>
    useDocumentWorkspaceState({ initialType: "IN", document }),
  );

describe("useDocumentWorkspaceState — the update payload", () => {
  it("sends a cleared field as null, not as a key that is missing", () => {
    const { result } = render(draft({}));

    act(() => {
      result.current.setNotes("");
      result.current.setPartnerId("");
      result.current.setScheduledDate("");
      result.current.setExternalReference("");
    });

    const payload = result.current.toUpdatePayload();

    expect(payload.notes).toBeNull();
    expect(payload.partner_id).toBeNull();
    expect(payload.scheduled_date).toBeNull();
    expect(payload.external_reference).toBeNull();
    // and the key is really there — `undefined` would vanish on the wire
    expect(Object.keys(payload)).toEqual(
      expect.arrayContaining([
        "notes",
        "partner_id",
        "scheduled_date",
        "external_reference",
      ]),
    );
  });

  it("sends back what a saved receipt holds, never more than the line", () => {
    const held = (quantity: string) =>
      draft({
        lines: [
          documentLine({
            product_template_id: "tpl-1",
            name: "Rice",
            quantity,
            held_quantity: "2.000",
            discrepancy_code: "QUALITY_HOLD",
          }),
        ],
      });

    expect(
      render(held("10.000")).result.current.toUpdatePayload().lines?.[0],
    ).toEqual(
      expect.objectContaining({
        held_quantity: 2,
        discrepancy_code: "QUALITY_HOLD",
      }),
    );
    expect(
      render(held("1.000")).result.current.toUpdatePayload().lines?.[0],
    ).toEqual(expect.objectContaining({ held_quantity: 1 }));
  });

  it("holds back only the goods the draft was written for, until cleared", () => {
    const saved = (over = {}) =>
      render(
        draft({
          lines: [
            documentLine({
              item_id: null,
              product_template_id: "tpl-1",
              name: "Rice",
              quantity: "10.000",
              held_quantity: "2.000",
              discrepancy_code: "DAMAGE",
              ...over,
            }),
          ],
        }),
      ).result;
    const heldAfter = (
      change: (form: ReturnType<typeof useDocumentWorkspaceState>) => void,
      over = {},
    ) => {
      const result = saved(over);
      act(() => change(result.current));
      return result.current.toUpdatePayload().lines?.[0].held_quantity;
    };
    const made = (form: ReturnType<typeof useDocumentWorkspaceState>) =>
      form.replaceLine(form.lines[0]._key, {
        ...form.lines[0],
        product_template_id: "tpl-2",
        held: undefined,
      });

    expect(heldAfter((form) => form.updateLine(0, { quantity: 8 }))).toBe(2);
    expect(
      heldAfter((form) =>
        form.updateLine(0, { product_template_id: "tpl-1", name: "Rice" }),
      ),
    ).toBe(2);
    expect(
      heldAfter((form) =>
        form.updateLine(0, { product_template_id: "tpl-2", name: "Sugar" }),
      ),
    ).toBeUndefined();
    expect(
      heldAfter((form) => form.updateLine(0, { held: undefined })),
    ).toBeUndefined();
    expect(heldAfter(made)).toBeUndefined();
    // Goods typed by hand that get their product are the same goods.
    expect(heldAfter(made, { product_template_id: null })).toBe(2);
  });

  it("keeps the values the user did not touch", () => {
    const { result } = render(draft({}));

    act(() => {
      result.current.setNotes("a new note");
    });

    const payload = result.current.toUpdatePayload();

    expect(payload.notes).toBe("a new note");
    expect(payload.partner_id).toBe("partner-1");
    expect(payload.target_location_id).toBe("loc-1");
    expect(payload.scheduled_date).toBe("2026-04-01");
  });
});
