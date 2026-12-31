import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { PricingCalculator } from "@/modules/maker/components/PricingCalculator";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

/**
 * The price calculator calls `mutate()` with no handler at the call site: its
 * failure is rendered in the sheet, under the button that caused it, and it
 * stays there instead of expiring like a toast. A price computed for the
 * previous quantity must not sit above the error: React Query clears `data`
 * when the next `mutate` starts.
 */
function renderWithQuery(node: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  server.resetHandlers();
});

describe("production reports its failures", () => {
  it("keeps a failed price calculation on screen and drops the previous price", async () => {
    const user = userEvent.setup();
    let call = 0;
    server.use(
      http.get("/api/v1/maker/pricing/margin/t-1", () =>
        HttpResponse.json({
          template_id: "t-1",
          target_margin_pct: "30",
          is_default: true,
        }),
      ),
      http.post("/api/v1/maker/pricing/compute", () => {
        call += 1;
        if (call === 1) {
          return HttpResponse.json({
            template_id: "t-1",
            produced_qty: "10",
            total_cost: "100.00",
            unit_cost: "10.00",
            target_margin_pct: "30",
            unit_sale_price: "14.29",
            ingredient_count: 2,
            unrated_ingredient_count: 0,
          });
        }
        return new HttpResponse(null, { status: 500 });
      }),
    );

    renderWithQuery(
      <PricingCalculator
        open
        onClose={vi.fn()}
        templateId="t-1"
        producedQty="10"
      />,
    );

    await user.click(screen.getByTestId("maker-pricing-preview-button"));
    expect(await screen.findByText(/14[.,]29/)).toBeInTheDocument();

    await user.click(screen.getByTestId("maker-pricing-preview-button"));

    expect(
      await screen.findByText("Could not calculate the price"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/14[.,]29/)).not.toBeInTheDocument();
  });
});
