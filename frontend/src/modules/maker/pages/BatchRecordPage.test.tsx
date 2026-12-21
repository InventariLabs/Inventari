import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { Route, Routes } from "react-router-dom";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { server } from "@/test/mocks/server";
import { renderRouted, screen } from "@/test/utils";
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
