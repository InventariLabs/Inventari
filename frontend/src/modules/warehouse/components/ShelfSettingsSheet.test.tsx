import { describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { render, screen, waitFor } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { ShelfSettingsSheet } from "./ShelfSettingsSheet";

describe("ShelfSettingsSheet", () => {
  it("opens on the walk order, not on the close button", async () => {
    server.use(
      http.get("/api/v1/warehouse/putaway/capacity", () =>
        HttpResponse.json(onePage([])),
      ),
      http.get("/api/v1/warehouse/putaway/capacity-settings/:id", () =>
        HttpResponse.json({ location_id: "shelf-1", single_product: false }),
      ),
    );

    render(
      <ShelfSettingsSheet
        location={{ id: "shelf-1", name: "Shelf A", sequence: 10 }}
        canWrite
        canWriteStorages
        onClose={vi.fn()}
      />,
    );

    const order = await screen.findByDisplayValue("10");
    await waitFor(() => expect(order).toHaveFocus());
  });
});
