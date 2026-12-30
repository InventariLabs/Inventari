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

/** What the sheet reads to know the money a price is typed in. */
function moneyOfTheOrganization(path: string) {
  if (path === "/organizations/my") return { id: "1", currency: "USD" };
  if (path === "/modules/my") return ["warehouse"];
  if (path === "/modules/focus") return { module: null };
  if (path === "/warehouse/profile") return {};
  return undefined;
}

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
      if (request.path === "/warehouse/partner-settlements") {
        return { id: "doc-1", number: "OUT/2026/0007" };
      }
      return moneyOfTheOrganization(request.path);
    });
    const user = userEvent.setup();

    render(<PartnerSettlementSlot data={data} />);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    expect(await screen.findByText("On record: 10")).toBeVisible();
    await user.type(screen.getByLabelText("Still there"), "4");
    // What is left is entered; what that leaves sold is shown before the press.
    expect(screen.getByText("On record: 10 · sold: 6")).toBeVisible();
    await user.type(screen.getByLabelText("Unit price"), "12.50");
    // The money is named on the box and summed before anything is booked.
    const net = screen.getByText("Net total").parentElement;
    expect(net).toHaveTextContent("$75.00");
    expect(screen.getByLabelText("Unit price").parentElement).toHaveTextContent(
      "$",
    );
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

  it("books no sale while a quantity or a price cannot be read", async () => {
    signInWith(["warehouse:read", "warehouse:write"]);
    recordRequests((request) => {
      if (request.path === "/stock-quants") return onePage([jamAtTheCafe]);
      if (request.path === "/warehouse/partner-settlements/sold") {
        return { date_from: "", date_to: "", lines: [], currency: null };
      }
      return moneyOfTheOrganization(request.path);
    });
    const user = userEvent.setup();
    const unreadable =
      "Write the number like 1200.5, without a thousands separator.";

    render(<PartnerSettlementSlot data={data} />);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    const left = await screen.findByLabelText("Still there");
    const price = screen.getByLabelText("Unit price");
    const book = screen.getByRole("button", { name: "Book the sale" });

    await user.type(left, "1,250");
    expect(left).toHaveAccessibleDescription(unreadable);
    expect(book).toBeDisabled();

    await user.clear(left);
    await user.type(left, "4");
    expect(book).toBeEnabled();

    await user.type(price, "1,250");
    expect(price).toHaveAccessibleDescription(
      expect.stringContaining(unreadable),
    );
    expect(book).toBeDisabled();
    // A price that is no number is worth nothing, not zero.
    expect(screen.queryByText("Net total")).not.toBeInTheDocument();
  });

  it("settles in the customer's list currency and takes the rate when none was used yet", async () => {
    signInWith(["warehouse:read", "warehouse:write"]);
    const requests = recordRequests((request) => {
      if (request.path === "/stock-quants") return onePage([jamAtTheCafe]);
      if (request.path === "/warehouse/partner-settlements/sold") {
        return {
          date_from: "",
          date_to: "",
          lines: [],
          currency: null,
          terms: { currency: "EUR", exchange_rate: null },
        };
      }
      if (request.path === "/warehouse/partner-settlements") {
        return { id: "doc-1", number: "OUT/2026/0008" };
      }
      if (request.path === "/organizations/my") {
        return { id: "1", currency: "PLN" };
      }
      if (request.path === "/modules/my") return ["warehouse"];
      if (request.path === "/modules/focus") return { module: null };
      if (request.path === "/warehouse/profile") return {};
      return undefined;
    });
    const user = userEvent.setup();

    render(<PartnerSettlementSlot data={data} />);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    expect(await screen.findByText("On record: 10")).toBeVisible();
    await user.type(screen.getByLabelText("Still there"), "4");
    await user.type(screen.getByLabelText("Unit price"), "12.50");
    const rate = await screen.findByLabelText("Rate (EUR)");
    // The list's currency names the typed price and the sum, not the
    // organization's.
    expect(screen.getByLabelText("Unit price").parentElement).toHaveTextContent(
      "€",
    );
    expect(screen.getByText("Net total").parentElement).toHaveTextContent(
      "€75.00",
    );
    expect(rate).toHaveValue("");
    const book = screen.getByRole("button", { name: "Book the sale" });
    expect(book).toBeDisabled();

    await user.type(rate, "4.25");
    await waitFor(() => expect(book).toBeEnabled());
    await user.click(book);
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
      exchange_rate: "4.25",
      lines: [
        {
          product_template_id: "jam",
          left_quantity: "4",
          unit_price: "12.50",
        },
      ],
    });
  });

  it("pre-fills the last rate used for the customer's currency", async () => {
    signInWith(["warehouse:read", "warehouse:write"]);
    recordRequests((request) => {
      if (request.path === "/stock-quants") return onePage([jamAtTheCafe]);
      if (request.path === "/warehouse/partner-settlements/sold") {
        return {
          date_from: "",
          date_to: "",
          lines: [],
          currency: null,
          terms: { currency: "EUR", exchange_rate: "4.25000000" },
        };
      }
      if (request.path === "/organizations/my") {
        return { id: "1", currency: "PLN" };
      }
      if (request.path === "/modules/my") return ["warehouse"];
      if (request.path === "/modules/focus") return { module: null };
      if (request.path === "/warehouse/profile") return {};
      return undefined;
    });
    const user = userEvent.setup();

    render(<PartnerSettlementSlot data={data} />);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    expect(await screen.findByLabelText("Rate (EUR)")).toHaveValue("4.25");
  });

  it("asks for no rate when no module keeps the books, even in a foreign document currency", async () => {
    signInWith(["warehouse:read", "warehouse:write"]);
    const requests = recordRequests((request) => {
      if (request.path === "/stock-quants") return onePage([jamAtTheCafe]);
      if (request.path === "/warehouse/partner-settlements/sold") {
        return {
          date_from: "",
          date_to: "",
          lines: [],
          currency: null,
          terms: null,
        };
      }
      if (request.path === "/warehouse/partner-settlements") {
        return { id: "doc-1", number: "OUT/2026/0009" };
      }
      if (request.path === "/organizations/my") {
        return { id: "1", currency: "PLN" };
      }
      if (request.path === "/modules/my") return ["warehouse"];
      if (request.path === "/modules/focus") return { module: null };
      if (request.path === "/warehouse/profile") {
        return { default_currency: "EUR" };
      }
      return undefined;
    });
    const user = userEvent.setup();

    render(<PartnerSettlementSlot data={data} />);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    expect(await screen.findByText("On record: 10")).toBeVisible();
    await user.type(screen.getByLabelText("Still there"), "4");
    await user.type(screen.getByLabelText("Unit price"), "12.50");
    await waitFor(() =>
      expect(
        screen.getByLabelText("Unit price").parentElement,
      ).toHaveTextContent("€"),
    );
    expect(screen.queryByLabelText(/^Rate \(/)).toBeNull();
    const book = screen.getByRole("button", { name: "Book the sale" });
    expect(book).toBeEnabled();
    await user.click(book);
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
      if (request.path === "/warehouse/partner-settlements/sold") {
        return { date_from: "", date_to: "", lines: [], currency: null };
      }
      return moneyOfTheOrganization(request.path);
    });
    const user = userEvent.setup();

    render(<PartnerSettlementSlot data={data} />);
    await user.click(await screen.findByRole("button", { name: "Settle" }));

    expect(
      await screen.findByText(
        "On record: 5 · not counted: 4 held or past its date",
      ),
    ).toBeVisible();
    // A name a phone cannot hold on one line wraps rather than being cut.
    expect(screen.getByText("Plum jam").className).not.toContain("truncate");
    // Nothing is summed while nothing is priced.
    expect(screen.queryByText("Net total")).toBeNull();
  });
});
