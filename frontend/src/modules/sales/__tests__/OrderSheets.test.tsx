import { describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { addDays, format } from "date-fns";

import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { settle } from "@/test/time";
import { fireEvent, render, screen, waitFor, within } from "@/test/utils";
import { formatDate } from "@/utils/formatters";

import type { Order, OrderLine } from "../api/sales";
import {
  AddLinesSheet,
  ConfirmSheet,
  EndSheet,
  HeaderSheet,
  LineSheet,
  PaymentSheet,
} from "../components/OrderSheets";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

// The real DateInput is a popover calendar; these tests only need the day
// the sheet sends.
vi.mock("@/components/ui/DateInput", () => ({
  DateInput: (props: {
    label: string;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <input
      aria-label={props.label}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));

const ORDER_ID = "33333333-3333-4333-8333-333333333333";
const LINE_ID = "55555555-5555-4555-8555-555555555555";

const order = {
  id: ORDER_ID,
  version: 3,
  lines: [] as OrderLine[],
  invoice_records: [],
  money: { paid: "0.00" } as Partial<Order["money"]> as Order["money"],
} as Partial<Order> as Order;
const line = {
  id: LINE_ID,
  name: "Raspberry syrup",
  quantity: "30.000",
  discount_percent: "7",
  list_price: "11.500000",
  unit_price: "10.70",
  quantity_shipped: "0.000",
  note: null,
} as OrderLine;

describe("the line sheet", () => {
  it("shows the net price before the discount and sends only what changed", async () => {
    let sent: unknown;
    server.use(
      http.patch(
        "/api/v1/sales/orders/:id/lines/:lineId",
        async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json(order);
        },
      ),
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(onePage([])),
      ),
    );
    const user = userEvent.setup();
    render(<LineSheet order={order} line={line} onClose={vi.fn()} />);

    // 11.50 is the price the discount applies to; 10.70 is what the order charges.
    const price = screen.getByLabelText("Price before tax and discount");
    expect(price).toHaveValue("11.50");

    await user.clear(price);
    await user.type(price, "11");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sent).toEqual({ version: 3, unit_price: "11" }));
  });
});

describe("an offer's valid-until date", () => {
  it("can be changed in the details, so an offer stops reading expired", async () => {
    let sent: unknown;
    server.use(
      http.patch("/api/v1/sales/orders/:id", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(order);
      }),
    );
    const offer = {
      ...order,
      status: "OFFER",
      valid_until: "2026-11-30",
    } as Order;
    const newDate = addDays(new Date(), 30).toISOString().slice(0, 10);
    const user = userEvent.setup();
    render(<HeaderSheet order={offer} onClose={vi.fn()} />);

    const field = screen.getByLabelText("Offer valid until");
    expect(field).toHaveValue("2026-11-30");
    await user.clear(field);
    await user.type(field, newDate);
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sent).toMatchObject({ valid_until: newDate }));
  });

  it("is asked for again when an expired offer is confirmed", async () => {
    let sent: unknown;
    server.use(
      http.post("/api/v1/sales/orders/:id/confirm", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(order);
      }),
    );
    const offer = {
      ...order,
      status: "OFFER",
      shipping_state: "expired",
      valid_until: "2026-11-30",
    } as Order;
    const newDate = addDays(new Date(), 30).toISOString().slice(0, 10);
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<ConfirmSheet order={offer} onClose={onClose} />);

    // The old date is named; the sheet cannot be sent without the new one.
    expect(
      screen.getByText(
        `This offer was valid until ${formatDate("2026-11-30")}. Set a new date to confirm it.`,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/2026-11-30/)).not.toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Confirm" });
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText("Offer valid until"), newDate);
    await user.click(submit);

    await waitFor(() =>
      expect(sent).toEqual({ version: 3, valid_until: newDate }),
    );
    expect(onClose).toHaveBeenCalled();
  });
});

describe("an order's days to pay", () => {
  it("refuses a value that is not a whole number instead of clearing it", async () => {
    let sent: unknown;
    server.use(
      http.patch("/api/v1/sales/orders/:id", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(order);
      }),
    );
    const user = userEvent.setup();
    render(
      <HeaderSheet
        order={{ ...order, status: "CONFIRMED", payment_terms_days: 14 }}
        onClose={vi.fn()}
      />,
    );

    const field = screen.getByLabelText("Days to pay");
    expect(field).toHaveValue("14");
    await user.clear(field);
    await user.type(field, "14 dni");
    expect(
      screen.getByText("A whole number from 0 to 365"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(sent).toBeUndefined();
  });
});

describe("cancelling an order", () => {
  const paid = {
    ...order,
    currency: "USD",
    money: { ...order.money, paid: "20.00" },
  } as Order;

  it("marks the irreversible button apart from the one that only leaves", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<EndSheet order={order} action="cancel" onClose={onClose} />);

    const submit = screen.getByRole("button", { name: "Cancel the order" });
    expect(submit).toHaveClass("bg-red-600");
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Keep the order" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("says what was already paid on the order", () => {
    render(<EndSheet order={paid} action="cancel" onClose={vi.fn()} />);
    expect(screen.getByText(/has been paid on this order/)).toHaveTextContent(
      /20[.,]00/,
    );
  });

  it("says nothing of payments when nothing was paid", () => {
    render(<EndSheet order={order} action="cancel" onClose={vi.fn()} />);
    expect(screen.queryByText(/has been paid on this order/)).toBeNull();
  });
});

describe("the order sheets' body", () => {
  it("takes the header and footer's 20px padding, not 16px", () => {
    const sheets = [
      <PaymentSheet key="payment" order={order} onClose={vi.fn()} />,
      <EndSheet key="end" order={order} action="cancel" onClose={vi.fn()} />,
      <ConfirmSheet
        key="confirm"
        order={{ ...order, valid_until: "2026-11-30" }}
        onClose={vi.fn()}
      />,
      <LineSheet key="line" order={order} line={line} onClose={vi.fn()} />,
      <AddLinesSheet key="add" order={order} onClose={vi.fn()} />,
      <HeaderSheet key="header" order={order} onClose={vi.fn()} />,
    ];
    for (const sheet of sheets) {
      const view = render(sheet);
      const body = screen.getByRole("dialog").querySelector(".overflow-y-auto");
      expect(body).not.toBeNull();
      expect(body).toHaveClass("p-5");
      expect(body).not.toHaveClass("p-4");
      view.unmount();
    }
  });
});

describe("adding several lines at once", () => {
  const added = (name: string): OrderLine => ({ ...line, id: name, name });

  /** The order behind the API; `answer` may refuse the nth request. */
  function serveLines(answer: (nth: number) => Response | null) {
    const sent: { name: string; version: number }[] = [];
    let current = order;
    server.use(
      http.post("/api/v1/sales/orders/:id/lines", async ({ request }) => {
        const body = (await request.json()) as {
          name: string;
          version: number;
        };
        sent.push({ name: body.name, version: body.version });
        const refused = answer(sent.length);
        if (refused) return refused;
        current = {
          ...current,
          version: current.version + 1,
          lines: [...current.lines, added(body.name)],
        };
        return HttpResponse.json(current);
      }),
    );
    return { sent, current: () => current };
  }

  async function typeServices(names: string[]) {
    const user = userEvent.setup();
    for (const [i, name] of names.entries()) {
      await user.click(screen.getByRole("button", { name: "Add a service" }));
      const field = screen.getAllByLabelText("Service or fee")[i]!;
      await user.type(field, name);
      await user.type(screen.getAllByLabelText("Price before tax")[i]!, "5");
    }
    return user;
  }
  const submit = () =>
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Add lines",
    });

  it("sends after a refusal only the lines not added yet, and names the added ones", async () => {
    const { sent, current } = serveLines((nth) =>
      nth === 2 ? HttpResponse.json({ detail: "boom" }, { status: 500 }) : null,
    );
    const onClose = vi.fn();
    const view = render(<AddLinesSheet order={order} onClose={onClose} />);
    const user = await typeServices(["Gift wrap", "Engraving", "Insurance"]);
    await user.click(submit());

    expect(await screen.findByText("Added: Gift wrap.")).toBeInTheDocument();
    expect(
      screen.getByText("The lines below were not added."),
    ).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Gift wrap")).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("Engraving")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    view.rerender(<AddLinesSheet order={current()} onClose={onClose} />);
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent.map((one) => one.name)).toEqual([
      "Gift wrap",
      "Engraving",
      "Engraving",
      "Insurance",
    ]);
  });

  it("names a line the order holds although its answer was lost, before adding it again", async () => {
    const { sent, current } = serveLines((nth) =>
      nth === 1 ? HttpResponse.error() : null,
    );
    const onClose = vi.fn();
    const view = render(<AddLinesSheet order={order} onClose={onClose} />);
    const user = await typeServices(["Gift wrap"]);
    await user.click(submit());
    await screen.findByText("The lines below were not added.");

    // Read again, the order has the line whose answer never came.
    view.rerender(
      <AddLinesSheet
        order={{ ...current(), version: 4, lines: [added("Gift wrap")] }}
        onClose={onClose}
      />,
    );
    await user.click(submit());
    expect(
      await screen.findByText(/The order now also has: Gift wrap\./),
    ).toBeInTheDocument();
    expect(sent).toHaveLength(1);
  });
});

describe("the figures typed on the sheets", () => {
  const priced = { ...order, currency: "EUR" };

  it("records a part paid with its day and note, and asks for no method", async () => {
    let sent: unknown;
    const paidOn = format(addDays(new Date(), -1), "yyyy-MM-dd");
    server.use(
      http.post("/api/v1/sales/orders/:id/payments", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(
          {
            id: "88888888-8888-4888-8888-888888888888",
            order_id: ORDER_ID,
            paid_on: paidOn,
            amount: "10.00",
            method: null,
            note: "advance",
            created_at: new Date().toISOString(),
          },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    render(<PaymentSheet order={order} onClose={vi.fn()} />);

    expect(screen.queryByLabelText("Method")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Amount"), "10");
    await user.type(screen.getByLabelText("Paid on"), paidOn);
    await user.type(screen.getByLabelText("Note"), "advance");
    await user.click(screen.getByRole("button", { name: "Save payment" }));

    await waitFor(() =>
      expect(sent).toEqual({ amount: "10", paid_on: paidOn, note: "advance" }),
    );
  });

  it("sends no payment it cannot read when its form is submitted", async () => {
    const sent = vi.fn();
    server.use(
      http.post("/api/v1/sales/orders/:id/payments", () => {
        sent();
        return HttpResponse.json({}, { status: 422 });
      }),
    );
    const user = userEvent.setup();
    render(<PaymentSheet order={order} onClose={vi.fn()} />);
    const amount = screen.getByLabelText("Amount");
    await user.type(amount, "1,250");

    // Enter in the amount box submits the form past the disabled button.
    fireEvent.submit(amount.closest("form")!);
    await settle();

    expect(sent).not.toHaveBeenCalled();
  });

  it("name the currency of a payment", () => {
    render(<PaymentSheet order={priced} onClose={vi.fn()} />);

    expect(within(screen.getByRole("dialog")).getByText("€")).toBeVisible();
  });

  it("name a line's unit and the currency of its price", () => {
    render(
      <LineSheet
        order={priced}
        line={{ ...line, unit: "kg" }}
        onClose={vi.fn()}
      />,
    );

    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByText("kg")).toBeVisible();
    expect(sheet.getByText("€")).toBeVisible();
  });
});
