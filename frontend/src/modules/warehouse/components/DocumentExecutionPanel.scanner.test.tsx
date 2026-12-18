import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/utils";
import { DocumentExecutionPanel } from "./DocumentExecutionPanel";
import { documentLine, warehouseDocument } from "@/test/factories/documents";
import { fakeClock, passTime } from "@/test/time";

/**
 * The camera reader is a chunk of its own, opened with the camera.
 *
 * A document screen draws a scan button but most visits never press it. The
 * two libraries behind the reader load when a camera starts, so the page's
 * first paint does not carry them; this holds the panel to that, with the
 * libraries replacing their factories the moment they are imported.
 */
const scanner = vi.hoisted(() => ({ reader: false, secondDecoder: false }));

vi.mock("html5-qrcode", () => {
  scanner.reader = true;
  class FakeHtml5Qrcode {
    isScanning = false;
    async start() {}
    async stop() {}
    clear() {}
    async applyVideoConstraints() {}
  }
  return {
    Html5Qrcode: FakeHtml5Qrcode,
    Html5QrcodeSupportedFormats: {
      QR_CODE: 0,
      EAN_13: 1,
      EAN_8: 2,
      UPC_A: 3,
      CODE_128: 4,
      CODE_39: 5,
    },
  };
});

vi.mock("jsqr", () => {
  scanner.secondDecoder = true;
  return { default: () => null };
});

const document = warehouseDocument({
  id: "doc-1",
  organization_id: "org-1",
  type: "IN",
  number: "PZ/2026/001",
  status: "CONFIRMED",
  partner_id: null,
  source_location_id: null,
  target_location_id: "loc-1",
  scheduled_date: null,
  notes: null,
  external_reference: null,
  lines: [
    documentLine({
      id: "line-1",
      document_id: "doc-1",
      item_id: "item-1",
      product_template_id: null,
      name: "Widget",
      brand: "ACME",
      barcode: "123456",
      quantity: "3",
      expected_quantity: "3",
      done_quantity: "0",
      batch_number: null,
      expiry_date: null,
      notes: null,
      line_number: 1,
    }),
  ],
  created_by: "user-1",
  confirmed_by: "user-1",
  created_at: "2026-04-01T10:00:00Z",
  updated_at: "2026-04-01T10:00:00Z",
  confirmed_at: "2026-04-01T11:00:00Z",
  completed_at: null,
});

describe("a document screen before the camera opens", () => {
  it("does not load the reader libraries until the camera is opened", async () => {
    fakeClock();
    render(
      <DocumentExecutionPanel
        document={document}
        isPending={false}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(scanner.reader).toBe(false);
    expect(scanner.secondDecoder).toBe(false);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Scan mode" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open camera" }));
    });
    // The camera panel switches on after its cooldown, then the hook starts
    // the reader once the panel is on the page.
    await passTime(200);
    await passTime(600);

    await act(async () => {
      await vi.waitFor(() => {
        expect(scanner.reader).toBe(true);
        expect(scanner.secondDecoder).toBe(true);
      });
    });
  });
});
