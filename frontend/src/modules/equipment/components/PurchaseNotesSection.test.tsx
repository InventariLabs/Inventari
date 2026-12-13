import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { PurchaseNotesSection } from "./PurchaseNotesSection";
import type { EquipmentFormData } from "../pages/AddEquipmentPage";

const form = {
  purchase_price: "",
  purchase_date: "",
  warranty_until: "",
  notes: "",
} as EquipmentFormData;

function renderSection(overrides: Partial<EquipmentFormData> = {}) {
  server.use(
    http.get("*/organizations/my", () =>
      HttpResponse.json({
        id: "org-1",
        name: "Test Org",
        currency: "PLN",
        created_at: "2026-01-01T00:00:00Z",
        created_by: null,
        enabled_modules: ["core", "items", "equipment"],
        settings: {},
      }),
    ),
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PurchaseNotesSection form={{ ...form, ...overrides }} onSet={vi.fn()} />
    </QueryClientProvider>,
  );
}

describe("PurchaseNotesSection", () => {
  /**
   * The label is the control's own, not hand-rolled and inline: a hand-rolled
   * label left the price field about 8px below the date field beside it in the
   * same grid row. Asking for
   * the control by its label is what proves the component renders it.
   */
  it("reaches the price field through its label", async () => {
    renderSection();

    const price = await screen.findByLabelText(/purchase price/i);
    expect(price).toHaveAttribute("type", "number");
  });

  it("describes the amount with the organization's currency", async () => {
    renderSection();

    // The currency arrives with the organization, so wait for it rather than
    // for the field — the field renders before the query settles.
    await screen.findByText("PLN");
    expect(
      screen.getByLabelText(/purchase price/i),
    ).toHaveAccessibleDescription("PLN");
  });

  /**
   * A stored price keeps the currency it was written in; the field must not
   * call that amount zloty just because the organization uses zloty now. The
   * note says which currency the saved amount is in and which one a price
   * typed here will be saved in.
   */
  it("names both currencies for a price stored in another one", async () => {
    renderSection({ currency: "USD", purchase_price: "4300" });

    await screen.findByText(/The saved price is in USD/);
    const price = screen.getByLabelText(/purchase price/i);
    expect(price).toHaveAccessibleDescription(
      "The saved price is in USD. A price entered here is saved in PLN — amounts are not converted.",
    );
    // The organization's symbol is gone: it would label the stored 4300 USD
    // as zloty, the disagreement this note replaces.
    expect(screen.queryByText("PLN")).not.toBeInTheDocument();
    expect(screen.getByText(/The saved price is in USD/)).toBeVisible();
  });

  it("lines the price and the date up although only the price has a note", async () => {
    // jsdom has no layout, so this pins the two halves of the rule: the row
    // is a field row, and the note under the price is marked as a note.
    renderSection({ currency: "USD", purchase_price: "4300" });

    const note = await screen.findByText(/The saved price is in USD/);
    expect(note).toHaveAttribute("data-field-note");
    expect(note.closest(".field-row")).not.toBeNull();
  });
});

/**
 * The section owns no state: every edit is handed to the page under the
 * form key it belongs to. The failure caught: a field wired to the wrong
 * key, so the price lands in the notes (or nowhere) on save.
 */
describe("PurchaseNotesSection — edits reach the page's form", () => {
  it("hands the price and the notes back under their own keys", () => {
    const onSet = vi.fn();
    server.use(
      http.get("*/organizations/my", () =>
        HttpResponse.json({ id: "org-1", name: "Test Org", currency: "PLN" }),
      ),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PurchaseNotesSection form={form} onSet={onSet} />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText(/purchase price/i), {
      target: { value: "1299.00" },
    });
    fireEvent.change(screen.getByLabelText("Notes"), {
      target: { value: "Bought with the docking station" },
    });

    expect(onSet).toHaveBeenCalledWith("purchase_price", "1299.00");
    expect(onSet).toHaveBeenCalledWith(
      "notes",
      "Bought with the docking station",
    );
  });
});
