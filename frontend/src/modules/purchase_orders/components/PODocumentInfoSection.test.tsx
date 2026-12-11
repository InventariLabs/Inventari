import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PODocumentInfoSection } from "./PODocumentInfoSection";

describe("PODocumentInfoSection", () => {
  it("lines the supplier and the date up although only one has a hint", () => {
    // jsdom has no layout, so this pins the two halves of the rule: the row
    // is a field row, and the hint under the supplier is marked as a note.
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

    const note = screen.getByText("A supplier is needed to confirm this order");
    expect(note).toHaveAttribute("data-field-note");
    expect(note.closest(".field-row")).not.toBeNull();
  });
});
