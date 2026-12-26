import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@/test/utils";
import { PODetailsCard } from "./PODetailsCard";
import type { PurchaseOrder } from "../types/purchase-orders";

const phone = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => phone.value,
}));
vi.mock("@/hooks/useDocumentCurrency", () => ({
  useDocumentCurrency: () => "USD",
}));

const order = (totalGross: string | null) =>
  ({
    id: "po-1",
    number: "PO/2026/017",
    status: "DRAFT",
    currency: "USD",
    scheduled_date: null,
    created_at: "2026-01-01T00:00:00",
    confirmed_at: null,
    notes: null,
    total_gross: totalGross,
    lines: [],
  }) as unknown as PurchaseOrder;

describe("PODetailsCard", () => {
  it("says an order with an unpriced line has no price yet, not 0.00", () => {
    render(<PODetailsCard po={order(null)} partnerName="Northgate" />);

    expect(screen.getByText("No price yet")).toBeInTheDocument();
    expect(screen.queryByText(/0\.00/)).not.toBeInTheDocument();
  });

  it("prints the total of an order it can state", () => {
    render(<PODetailsCard po={order("120.00")} partnerName="Northgate" />);

    expect(screen.getByText(/120\.00/)).toBeInTheDocument();
    expect(screen.queryByText("No price yet")).not.toBeInTheDocument();
  });
});

describe("PODetailsCard on a phone", () => {
  afterEach(() => {
    phone.value = false;
  });

  const facts = (po: PurchaseOrder) => {
    phone.value = true;
    render(<PODetailsCard po={po} partnerName={null} />);
    return screen.getAllByRole("term").map((term) => term.textContent);
  };

  it("leaves the currency to the amount and the dates to the steps", () => {
    const labels = facts({
      ...order("120.00"),
      status: "CONFIRMED",
      confirmed_at: "2026-01-02T00:00:00",
      notes: "Ring twice",
    });

    expect(labels).toEqual([
      "Supplier",
      "Scheduled date",
      "Order value (gross)",
      "Notes",
    ]);
    expect(screen.getByText("$120.00")).toBeInTheDocument();
    const steps = within(
      screen.getByRole("list", { name: "Status progress" }),
    ).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      "DraftJan 1, 2026",
      "ConfirmedJan 2, 2026",
      "Completed",
    ]);
    expect(steps[1]).toHaveAttribute("aria-current", "step");
  });

  it("names the currency of an order without a price", () => {
    facts(order(null));
    expect(screen.getByText("No price yet · USD")).toBeInTheDocument();
  });
});
