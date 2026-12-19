import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PODocumentInfoSection } from "./PODocumentInfoSection";

function renderSection() {
  render(
    <PODocumentInfoSection
      eyebrow="Document information"
      hint="Enter basic order details"
      partnerLabel="Supplier"
      selectPartnerPlaceholder="Select supplier..."
      searchPartnerPlaceholder="Search"
      noPartnersFoundMessage="None"
      partnerRequiredHint="A supplier is needed to confirm this order"
      partners={[]}
      onPartnerSearch={vi.fn()}
      partnersLoading={false}
      partnerId=""
      onPartnerChange={vi.fn()}
      scheduledDateLabel="Scheduled date"
      scheduledDate=""
      onScheduledDateChange={vi.fn()}
      notesLabel="Notes"
      notes=""
      onNotesChange={vi.fn()}
      onPartnerCreate={vi.fn()}
      createPartnerLabel="New supplier"
    />,
  );
}

describe("PODocumentInfoSection", () => {
  it("opens on the supplier, the first field of the order", () => {
    renderSection();

    expect(screen.getByRole("combobox", { name: /Supplier/ })).toHaveFocus();
  });

  it("lines the supplier and the date up although only one has a hint", () => {
    // jsdom has no layout, so this pins the two halves of the rule: the row
    // is a field row, and the hint under the supplier is marked as a note.
    renderSection();

    const note = screen.getByText("A supplier is needed to confirm this order");
    expect(note).toHaveAttribute("data-field-note");
    const row = note.closest(".field-row");
    expect(row).not.toBeNull();
    // A wrapped supplier name grows its trigger; the date stays top-aligned
    // with it instead of being pushed down to match its bottom edge.
    expect(row).toHaveClass("items-start");
  });
});
