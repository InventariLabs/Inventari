import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { PartnerList } from "./PartnerList";
import { PartnerDetailRows } from "./PartnerDetails";
import type { Partner } from "@/types";

const EMAIL = "do.testowania@wypozyczalnia-example.com";

const partner: Partner = {
  id: "p-1",
  organization_id: "org-1",
  name: "Jan Kowalski Wypożyczenia",
  type: "BOTH",
  tax_id: "PL123",
  is_consumer: false,
  email: EMAIL,
  phone: "+48 123 456 789",
  contact_person: "Jan Kowalski",
  is_active: true,
  created_by: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  document_count: 4,
  total_amount: "120.5",
  turnover_currency: "EUR",
  last_activity_at: null,
  purchase_order_count: 2,
};

describe("a long partner e-mail at phone width", () => {
  const original = window.matchMedia;
  afterEach(() => {
    window.matchMedia = original;
  });

  it("wraps the card address after its separators, not inside a word", () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    render(
      <PartnerList
        partners={[partner]}
        canWrite={false}
        onOpen={vi.fn()}
        onEdit={vi.fn()}
        onToggleActive={vi.fn()}
      />,
    );

    const shown = screen.getByText(EMAIL);
    expect(shown.textContent).toBe(EMAIL);
    expect(shown.querySelectorAll("wbr")).toHaveLength(4);
  });

  it("wraps the sheet and data-tab address after its separators", () => {
    const { container } = render(<PartnerDetailRows partner={partner} />);

    const shown = screen.getByText(EMAIL);
    expect(container).toContainElement(shown);
    expect(shown.querySelectorAll("wbr")).toHaveLength(4);
  });
});
