import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { Route, Routes } from "react-router-dom";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { server } from "@/test/mocks/server";
import { renderRouted, screen, waitFor } from "@/test/utils";
import BatchRecordPage from "./BatchRecordPage";

describe("the record of a batch that is not finished", () => {
  it("says why and leads to the batch", async () => {
    server.use(
      http.get("*/maker/production/orders/run-1/record", () =>
        HttpResponse.json(
          { detail: "The batch is not finished yet." },
          { status: 400 },
        ),
      ),
    );
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <Routes>
          <Route
            path="/maker/production/:orderId/record"
            element={<BatchRecordPage />}
          />
        </Routes>
      </PageHeaderContext.Provider>,
      { address: "/maker/production/run-1/record" },
    );

    expect(
      await screen.findByRole("link", { name: "Open the batch" }),
    ).toHaveAttribute("href", "/maker/production/run-1");
  });
});

describe("the record of a finished batch", () => {
  it("is headed by the product and the day, not the document number", async () => {
    server.use(
      http.get("*/maker/production/orders/run-1/record", () =>
        HttpResponse.json({
          number: "PR/2026/0001",
          output_template_name: "Smoked bacon",
          production_date: "2026-03-31",
          output_batches: [],
          ingredients: [],
          notes: null,
        }),
      ),
    );
    const setHeader = vi.fn();
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
        <Routes>
          <Route
            path="/maker/production/:orderId/record"
            element={<BatchRecordPage />}
          />
        </Routes>
      </PageHeaderContext.Provider>,
      { address: "/maker/production/run-1/record" },
    );

    await waitFor(() =>
      expect(setHeader).toHaveBeenLastCalledWith(
        expect.objectContaining({
          subtitle: expect.stringMatching(/^Smoked bacon, .*31/),
          // The order it belongs to is the level above.
          backTo: "/maker/production/run-1",
          backLabel: "PR/2026/0001",
        }),
      ),
    );
  });
});
