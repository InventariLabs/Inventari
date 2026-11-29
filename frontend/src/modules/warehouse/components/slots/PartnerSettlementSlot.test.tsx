import { afterEach, describe, expect, it } from "vitest";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { render, screen, waitFor } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { recordRequests } from "@/test/requestLog";
import { signInWith, signOut } from "@/test/auth";
import PartnerSettlementSlot from "./PartnerSettlementSlot";

const data = {
  partnerId: "p1",
  partnerName: "Lipowa",
  places: [{ id: "cafe", name: "Café Lipowa", fullPath: null }],
};

const jamAtTheCafe = {
  id: "q1",
  product_template_id: "jam",
  location_id: "cafe",
  lot_id: null,
  quantity: "10.000",
  reserved_quantity: "0.000",
  available_quantity: "0.000",
  product_name: "Plum jam",
  uom_symbol: null,
  location_name: "Café Lipowa",
  lot_name: null,
  lot_status: null,
  expiry_date: null,
  at_partner_name: "Lipowa",
};

afterEach(() => signOut());

describe("what sold at a partner, and settling it", () => {
  it("lists what sold over the period", async () => {
    signInWith(["warehouse:read"]);
    server.use(
      http.get("/api/v1/warehouse/partner-settlements/sold", ({ request }) =>
        HttpResponse.json({
          // The period the slot asked for, whatever today is.
          date_from: new URL(request.url).searchParams.get("date_from") ?? "",
          date_to: new URL(request.url).searchParams.get("date_to") ?? "",
          lines: [
            {
              product_template_id: "jam",
              product_name: "Plum jam",
              quantity: "6.000",
              uom_symbol: "kg",
              value: "72.00",
            },
          ],
          currency: "EUR",
        }),
      ),
    );

    render(<PartnerSettlementSlot data={data} />);

    expect(await screen.findByText("Plum jam")).toBeVisible();
    expect(screen.getByText(/6 kg · €72\.00/)).toBeVisible();
    // Reading is not settling: a reader without write access is not offered it.
    expect(screen.queryByRole("button", { name: "Settle" })).toBeNull();
  });

  it("books what is left as the rest sold, at the price given", async () => {
    signInWith(["warehouse:read", "warehouse:write"]);
    const requests = recordRequests((request) => {
      if (request.path === "/stock-quants") return onePage([jamAtTheCafe]);
      if (request.path === "/warehouse/partner-settlements/sold") {
        return { date_from: "", date_to: "", lines: [], currency: null };
      }
      return { id: "doc-1", number: "OUT/2026/0007" };
    });
    const user = userEvent.setup();

    render(<PartnerSettlementSlot data={data} />);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    expect(await screen.findByText("On record: 10")).toBeVisible();
    await user.type(screen.getByLabelText("Still there"), "4");
    // What is left is entered; what that leaves sold is shown before the press.
    expect(screen.getByText("On record: 10 · sold: 6")).toBeVisible();
    await user.type(screen.getByLabelText("Unit price"), "12.50");
    await user.click(screen.getByRole("button", { name: "Book the sale" }));

    // Booked, the sheet closes.
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Book the sale" }),
      ).toBeNull(),
    );
    const settled = requests.find(
      (request) =>
        request.method === "POST" &&
        request.path === "/warehouse/partner-settlements",
    );
    expect(settled?.body).toEqual({
      partner_id: "p1",
      location_id: "cafe",
      lines: [
        {
          product_template_id: "jam",
          left_quantity: "4",
          unit_price: "12.50",
        },
      ],
    });
  });

  it("counts only the partner's places, and says what it leaves out", async () => {
    signInWith(["warehouse:read", "warehouse:write"]);
    recordRequests((request) => {
      if (request.path === "/stock-quants") {
        return onePage([
          { ...jamAtTheCafe, quantity: "5.000" },
          // A batch past its date at the café: it may not leave.
          {
            ...jamAtTheCafe,
            id: "q2",
            lot_id: "old",
            quantity: "4.000",
            lot_status: "expired",
          },
          // A gallery's shelf inside the café holds the gallery's goods.
          {
            ...jamAtTheCafe,
            id: "q3",
            location_id: "gallery",
            location_name: "Gallery shelf",
            at_partner_name: "Galeria",
          },
        ]);
      }
      return { date_from: "", date_to: "", lines: [], currency: null };
    });
    const user = userEvent.setup();

    render(<PartnerSettlementSlot data={data} />);
    await user.click(await screen.findByRole("button", { name: "Settle" }));

    expect(
      await screen.findByText(
        "On record: 5 · not counted: 4 held or past its date",
      ),
    ).toBeVisible();
  });
});
