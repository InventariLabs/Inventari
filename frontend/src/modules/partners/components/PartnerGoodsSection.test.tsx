import { describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { render, screen, within } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { settle } from "@/test/time";
import { moduleRegistry, slotComponent } from "@/lib/moduleRegistry";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import type { PartnerStock } from "@/lib/api/partners";
import { PartnerGoodsSection } from "./PartnerGoodsSection";

vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useModules: () => ({
    enabledModules: ["partners", "goods_demo"],
    isModuleEnabled: () => true,
  }),
}));

function SettleStandIn({ data }: { data: SlotDataMap["partner_goods_extra"] }) {
  return (
    <p>
      Settle {data.partnerName} at {data.places.map((p) => p.name).join("+")}
    </p>
  );
}

moduleRegistry.register({
  name: "goods_demo",
  routes: [],
  slots: [
    {
      slot: "partner_goods_extra",
      component: slotComponent(SettleStandIn),
    },
  ],
});

function serveStock(stock: PartnerStock) {
  server.use(
    http.get("/api/v1/partners/p1/stock", () => HttpResponse.json(stock)),
  );
}

describe("the goods at a partner, in the partner's sheet", () => {
  it("lists what stands at their places, in quantity and value", async () => {
    serveStock({
      places: [
        { id: "cafe", name: "Café Lipowa", full_path: "Outlets › Café Lipowa" },
      ],
      lines: [
        {
          product_template_id: "jam",
          product_name: "Plum jam",
          uom_symbol: null,
          quantity: "6.000",
          value: "15.00",
        },
      ],
      total_value: "15.00",
      currency: "EUR",
    });

    render(<PartnerGoodsSection partnerId="p1" partnerName="Lipowa" />);

    expect(await screen.findByText("Goods at this partner")).toBeVisible();
    expect(screen.getByText("Outlets › Café Lipowa")).toBeVisible();
    const row = screen.getByRole("row", { name: /Plum jam/ });
    expect(row).toHaveTextContent("6");
    expect(row).toHaveTextContent("€15.00");
    // The number and its unit stay on one line on a phone.
    expect(within(row).getByRole("cell", { name: /^6/ })).toHaveClass(
      "whitespace-nowrap",
    );
  });

  it("lets a module add to it, handing over the partner and their places", async () => {
    serveStock({
      places: [{ id: "cafe", name: "Café Lipowa", full_path: null }],
      lines: [],
      total_value: null,
      currency: null,
    });

    render(<PartnerGoodsSection partnerId="p1" partnerName="Lipowa" />);

    expect(
      await screen.findByText("Settle Lipowa at Café Lipowa"),
    ).toBeVisible();
  });

  it("shows nothing for a partner with no place", async () => {
    let asked = false;
    server.use(
      http.get("/api/v1/partners/p1/stock", () => {
        asked = true;
        return HttpResponse.json({
          places: [],
          lines: [],
          total_value: null,
          currency: null,
        });
      }),
    );

    const { container } = render(
      <PartnerGoodsSection partnerId="p1" partnerName="Lipowa" />,
    );

    await settle();
    expect(asked).toBe(true);
    expect(container).toBeEmptyDOMElement();
  });
});
