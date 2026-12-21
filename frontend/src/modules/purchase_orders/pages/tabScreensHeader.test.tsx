import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { renderRouted, waitFor } from "@/test/utils";
import POSettingsPage from "./POSettingsPage";
import PricelistPage from "./PricelistPage";
import PurchaseOrdersTemplatesPage from "./PurchaseOrdersTemplatesPage";
import ReorderRulesPage from "./ReorderRulesPage";

describe("the screens behind the purchasing module's own tabs", () => {
  it.each([
    ["templates", PurchaseOrdersTemplatesPage],
    ["settings", POSettingsPage],
    ["price list", PricelistPage],
    ["reorder rules", ReorderRulesPage],
  ])("%s offers no back arrow, like its siblings", async (_name, Page) => {
    server.use(
      http.get("*/purchase-orders/templates", () =>
        HttpResponse.json(onePage([])),
      ),
      http.get("*/purchase-orders/settings", () => HttpResponse.json({})),
    );
    const setHeader = vi.fn<(data: PageHeaderData) => void>();
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
        <Page />
      </PageHeaderContext.Provider>,
    );

    await waitFor(() => expect(setHeader).toHaveBeenCalled());
    for (const [header] of setHeader.mock.calls) {
      expect(header.backTo).toBeUndefined();
    }
  });
});
