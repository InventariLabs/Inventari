import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/utils";
import { LotTrace } from "./LotTrace";

/** What the mocked trace query answers now: a re-read that failed with the
 *  trace still in hand, or a read that never produced one. */
const query = vi.hoisted(() => ({
  failed: false,
  hasTrace: true,
  refetch: vi.fn(),
}));

const FLOUR = {
  lot_id: "flour",
  lot_name: "F-01",
  product_name: "Rye flour",
  uom_symbol: "kg",
  expiry_date: null,
  made_from_lot_id: null,
  received: [
    {
      direction: "in",
      reference_type: "document",
      reference_id: "receipt",
      label: "GR/0001",
      partner_id: "p1",
      partner_name: "Grain Co",
      partner_address: "1 Field Rd, Leeds",
      moved_at: "2026-09-01T10:00:00Z",
      quantity: "100.000",
      produced: [],
    },
  ],
  sent: [],
};

vi.mock("../../hooks/useStockLot", () => ({
  useLotTrace: () => ({
    data: query.hasTrace
      ? { lot_id: "flour", lots: [FLOUR], truncated: false }
      : undefined,
    isLoading: false,
    isError: query.failed,
    error: query.failed ? { message: "Network Error" } : null,
    refetch: query.refetch,
  }),
}));

describe("LotTrace — a failed re-read", () => {
  beforeEach(() => {
    query.failed = false;
    query.hasTrace = true;
    query.refetch.mockClear();
  });

  it("keeps the trace it already read and says it may be out of date", async () => {
    query.failed = true;
    renderWithProviders(<LotTrace lotId="flour" />);

    // The batch's own page keeps its record; the trace it was reading stays
    // too, so a dropped connection does not take away what was in hand.
    expect(screen.getByText("Grain Co")).toBeInTheDocument();
    expect(screen.getByText("GR/0001")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This trace could not be refreshed. What you see may be out of date.",
      ),
    ).toBeInTheDocument();
    // The rows still on screen are still something to hand over.
    expect(screen.getByRole("button", { name: /export/i })).toBeEnabled();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(query.refetch).toHaveBeenCalledTimes(1);
  });

  it("reports a failed read that never produced a trace", () => {
    query.failed = true;
    query.hasTrace = false;
    renderWithProviders(<LotTrace lotId="flour" />);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Grain Co")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /export/i })).toBeDisabled();
  });
});
