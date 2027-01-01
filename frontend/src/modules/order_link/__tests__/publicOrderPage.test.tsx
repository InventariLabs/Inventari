import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router-dom";

import i18n from "@/i18n/config";
import { server } from "@/test/mocks/server";
import { QueryWrapper } from "@/test/queryWrapper";
import type { components } from "@/types/api-generated";

import PublicOrderPage from "../pages/PublicOrderPage";

type Page = components["schemas"]["OrderLinkPage"];
type Content = components["schemas"]["PageContent"];
type Order = components["schemas"]["PageOrder"];

const order: Order = {
  id: "o-1",
  number: "ZK/1",
  state: "waiting",
  sent_at: "2026-11-28T09:14:00Z",
  currency: "PLN",
  total_gross: "26.10",
  asked_total_gross: null,
  wanted_date: "2026-11-30",
  promised_date: null,
  confirmed_at: null,
  ended_at: null,
  shipped_on: null,
  paid_in_full: false,
  customer_reference: null,
  note: null,
  reason: null,
  lines: [
    {
      product_id: "p-1",
      name: "Jam",
      unit: "pcs",
      quantity: "2.000",
      asked_quantity: null,
      line_gross: "26.10",
      expected_on: null,
    },
  ],
  packing_lists: [],
};

const content: Content = {
  customer_name: "Corner Cafe",
  is_consumer: false,
  can_email: true,
  delivery_address: null,
  currency: "PLN",
  products: [
    {
      product_id: "p-1",
      name: "Jam",
      category: "Preserves",
      category_code: "preserves",
      unit: "pcs",
      net_price: "13.05",
      gross_price: "14.09",
      min_quantity: null,
      breaks: [],
      in_stock: true,
      free_quantity: null,
      available_from: null,
    },
  ],
  today: "2026-11-28",
  earliest_day: "2026-11-30",
  latest_day: "2026-12-15",
  cutoff_hour: 12,
  delivery_days: [0, 1, 2, 3, 4],
  orders: [],
  last_order: null,
  waiting: 0,
};

const live = (changes: Partial<Content> = {}): Page => ({
  status: "live",
  seller: { name: "Zofia Preserves", phone: null, email: null },
  content: { ...content, ...changes },
});

const ROOT = "*/public/order-link";

// The clock stands on the day `content` calls today: a date of any other year is
// printed with its year.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

function open(address = "/public/order#tok-1") {
  return render(
    <QueryWrapper>
      <MemoryRouter initialEntries={[address]}>
        <PublicOrderPage />
      </MemoryRouter>
    </QueryWrapper>,
  );
}

const quantity = () => screen.findByRole("textbox", { name: "Quantity: Jam" });

/** Picks the wanted day, which no order goes without, and sends. */
async function send(
  user: ReturnType<typeof userEvent.setup>,
  button = "Send order",
) {
  await user.selectOptions(screen.getByRole("combobox"), "2026-11-30");
  await user.click(screen.getByRole("button", { name: button }));
}

const REFUSAL =
  "A quantity is larger than one order line can take; lower it or split the order";

const priced = () =>
  HttpResponse.json({
    currency: "PLN",
    lines: [
      {
        product_id: "p-1",
        name: "Jam",
        unit: "pcs",
        quantity: "2.000",
        unit_price: "13.05",
        net: "26.10",
        gross: "28.19",
        short: false,
      },
    ],
    total_net: "26.10",
    total_tax: "2.09",
    total_gross: "28.19",
  });

const refused = () =>
  HttpResponse.json(
    { detail: { code: "ORDER_LINK_QUANTITY_TOO_LARGE", message: REFUSAL } },
    { status: 409 },
  );

describe("the customer's order page", () => {
  it("shows no order form when there is nothing to order, and keeps the orders", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            products: [],
            orders: [order],
            delivery_address: "Harbour Street 4",
          }),
        ),
      ),
    );
    open();

    expect(
      await screen.findByText(
        "There is nothing to order yet. Contact the seller.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Send order" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/A different address this time/),
    ).not.toBeInTheDocument();
    expect(screen.getByText("ZK/1")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Withdraw order" }),
    ).toBeInTheDocument();
    // Changing an order would open the form again.
    expect(
      screen.queryByRole("button", { name: "Change order" }),
    ).not.toBeInTheDocument();
  });

  it("names a seeded category in the reader's language through its code", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            products: [
              {
                ...content.products[0],
                category: "Deli",
                category_code: "deli",
              },
              { ...content.products[0], product_id: "p-2", name: "Plum" },
            ],
          }),
        ),
      ),
    );
    open();

    expect(
      await screen.findByRole("heading", { name: "Cold cuts" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Deli" }),
    ).not.toBeInTheDocument();
  });

  it("shows gross prices with net beside them and a gross line sum that matches the total", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            products: [
              {
                ...content.products[0],
                net_price: "90.00",
                gross_price: "94.50",
                breaks: [
                  {
                    min_quantity: "12.000",
                    net_price: "85.00",
                    gross_price: "89.25",
                  },
                ],
              },
            ],
          }),
        ),
      ),
      http.post(`${ROOT}/basket`, () =>
        HttpResponse.json({
          currency: "PLN",
          lines: [
            {
              product_id: "p-1",
              name: "Jam",
              unit: "pcs",
              quantity: "2.000",
              unit_price: "90.00",
              net: "180.00",
              gross: "189.00",
              short: false,
            },
          ],
          total_net: "180.00",
          total_tax: "9.00",
          total_gross: "189.00",
        }),
      ),
    );
    const user = userEvent.setup();
    open();

    const input = await quantity();
    expect(
      screen.getByText("Prices include tax; net shown beside each"),
    ).toBeInTheDocument();
    const row = input.closest("li");
    expect(row).not.toBeNull();
    expect(
      within(row!).getByText(/^PLN\s94\.50\s\/\spcs\.$/),
    ).toBeInTheDocument();
    expect(within(row!).getByText(/^net\sPLN\s90\.00$/)).toBeInTheDocument();
    expect(
      within(row!).getByText(/^from 12 pcs\. at PLN\s89\.25/),
    ).toBeInTheDocument();
    expect(within(row!).getByText(/net\sPLN\s85\.00$/)).toBeInTheDocument();

    await user.type(input, "2");

    expect(
      await within(row!).findByText(
        /2 pcs\. × PLN\s90\.00 net · PLN\s189\.00 gross/,
      ),
    ).toBeInTheDocument();
    expect(within(row!).getByText(/^PLN\s189\.00$/)).toBeInTheDocument();

    const summary = screen.getByText("Net").closest("dl");
    expect(summary).not.toBeNull();
    const amount = (label: string) =>
      within(summary!).getByText(label).nextElementSibling?.textContent;
    expect(amount("Net")).toMatch(/180\.00/);
    expect(amount("Tax")).toMatch(/9\.00/);
    expect(amount("Total")).toMatch(/189\.00/);
  });

  it("shows a price finer than a cent in full", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            products: [
              {
                ...content.products[0],
                net_price: "0.025",
                gross_price: "0.03075",
              },
            ],
          }),
        ),
      ),
    );
    open();

    const row = (await quantity()).closest("li")!;

    expect(within(row).getByText(/PLN\s0\.03075/)).toBeInTheDocument();
    expect(within(row).getByText(/^net\sPLN\s0\.025$/)).toBeInTheDocument();
  });

  it("shows one plain price and no tax wording when the offer charges none", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            orders: [order],
            products: [
              {
                ...content.products[0],
                net_price: "90.00",
                gross_price: "90.00",
                breaks: [
                  {
                    min_quantity: "12.000",
                    net_price: "85.00",
                    gross_price: "85.00",
                  },
                ],
              },
            ],
          }),
        ),
      ),
      http.post(`${ROOT}/basket`, () =>
        HttpResponse.json({
          currency: "PLN",
          lines: [
            {
              product_id: "p-1",
              name: "Jam",
              unit: "pcs",
              quantity: "2.000",
              unit_price: "90.00",
              net: "180.00",
              gross: "180.00",
              short: false,
            },
          ],
          total_net: "180.00",
          total_tax: "0.00",
          total_gross: "180.00",
        }),
      ),
    );
    const user = userEvent.setup();
    open();

    const input = await quantity();
    const row = input.closest("li")!;
    expect(
      within(row).getByText(/^PLN\s90\.00\s\/\spcs\.$/),
    ).toBeInTheDocument();
    expect(
      within(row).getByText(/^from 12 pcs\. at PLN\s85\.00$/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Price", { selector: "form span" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Value", { selector: "form span" }),
    ).toBeInTheDocument();

    await user.type(input, "2");

    expect(
      await within(row).findByText(/^2 pcs\. × PLN\s90\.00 = PLN\s180\.00$/),
    ).toBeInTheDocument();
    expect(screen.getByText("Total", { selector: "form dt" })).toBeVisible();
    // Element by element: the body's joined text glues words to neighbours.
    expect(screen.queryAllByText(/\b(net|gross|tax)\b/i)).toEqual([]);
  });

  it("sends the token in its own header, prices on the server and sends the order", async () => {
    const seen: { url: string; token: string | null }[] = [];
    const sent: unknown[] = [];
    let orders: Order[] = [];
    server.use(
      http.get(`${ROOT}/page`, ({ request }) => {
        seen.push({
          url: request.url,
          token: request.headers.get("X-Order-Link"),
        });
        return HttpResponse.json(live({ orders }));
      }),
      http.post(`${ROOT}/basket`, () =>
        HttpResponse.json({
          currency: "PLN",
          lines: [
            {
              product_id: "p-1",
              name: "Jam",
              unit: "pcs",
              quantity: "2.000",
              unit_price: "13.05",
              net: "26.10",
              gross: "28.19",
              short: true,
            },
          ],
          total_net: "26.10",
          total_tax: "2.09",
          total_gross: "28.19",
        }),
      ),
      http.post(`${ROOT}/orders`, async ({ request }) => {
        sent.push(await request.json());
        orders = [order];
        return HttpResponse.json(
          { order_id: "o-1", number: "ZK/1", receipt_mailed: true },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "2");
    expect((await screen.findAllByText(/28\.19/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/Not all at once/)).toBeInTheDocument();
    await send(user);

    expect(
      await screen.findByText("We have your order ZK/1"),
    ).toBeInTheDocument();
    expect(sent).toEqual([
      {
        key: expect.stringMatching(/^[0-9a-f]{32}$/),
        wanted_date: "2026-11-30",
        customer_reference: null,
        note: null,
        lines: [{ product_id: "p-1", quantity: "2" }],
      },
    ]);
    expect(seen[0].token).toBe("tok-1");
    expect(seen[0].url).not.toContain("tok-1");
  });

  it("sends no quantity whose comma may separate thousands", async () => {
    server.use(
      http.get(`${ROOT}/page`, () => HttpResponse.json(live())),
      http.post(`${ROOT}/basket`, priced),
    );
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "1,250");

    expect(await quantity()).toHaveAccessibleDescription(/Enter a number/);
    expect(
      await screen.findByRole("button", { name: "Send order" }),
    ).toBeDisabled();
  });

  it("sends an order although earlier orders still wait", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(live({ waiting: 4, orders: [order] })),
      ),
      http.post(`${ROOT}/basket`, priced),
      http.post(`${ROOT}/orders`, () =>
        HttpResponse.json(
          { order_id: "o-1", number: "ZK/1", receipt_mailed: false },
          { status: 201 },
        ),
      ),
    );
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "2");
    expect(
      await screen.findByRole("button", { name: "Send order" }),
    ).toBeEnabled();
    await send(user);

    expect(
      await screen.findByText("We have your order ZK/1"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/orders are already waiting/)).toBeNull();
    expect(screen.queryByText(/wait at once/)).toBeNull();
    expect(document.body.textContent).not.toContain("sent.");
  });

  it("says in its own words that the limiter refused", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          { error: "Rate limit exceeded: 30 per 1 minute" },
          { status: 429 },
        ),
      ),
    );
    open();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many requests in a short time. Wait a minute and try again.",
    );
    expect(screen.queryByText(/Rate limit exceeded/)).not.toBeInTheDocument();
  });

  it("offers no delivery day past the last day the server takes", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            earliest_day: "2026-10-05",
            latest_day: "2026-11-16",
            delivery_days: [0],
          }),
        ),
      ),
    );
    open();

    const options = await screen.findAllByRole("option");

    expect(options.map((option) => option.getAttribute("value"))).toEqual([
      "",
      "2026-10-05",
      "2026-10-12",
      "2026-10-19",
      "2026-10-26",
      "2026-11-02",
      "2026-11-09",
      "2026-11-16",
    ]);
  });

  it("clears the send refusal when the customer lowers the quantity", async () => {
    server.use(
      http.get(`${ROOT}/page`, () => HttpResponse.json(live())),
      http.post(`${ROOT}/basket`, priced),
      http.post(`${ROOT}/orders`, refused),
    );
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "9999999");
    await send(user);
    expect(await screen.findByText(REFUSAL)).toBeInTheDocument();

    await user.clear(await quantity());
    await user.type(await quantity(), "2");

    await waitFor(() =>
      expect(screen.queryByText(REFUSAL)).not.toBeInTheDocument(),
    );
    expect((await screen.findAllByText(/28\.19/)).length).toBeGreaterThan(0);
  });

  it("clears the send refusal when another part of the order changes", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            last_order: {
              number: "ZK/0",
              day: "2026-11-23",
              note: null,
              lines: [
                {
                  product_id: "p-1",
                  name: "Jam",
                  quantity: "2.000",
                },
              ],
            },
          }),
        ),
      ),
      http.post(`${ROOT}/basket`, priced),
      http.post(`${ROOT}/orders`, refused),
    );
    const user = userEvent.setup();
    open();
    await user.type(await quantity(), "1");

    const sendAgain = async () => {
      await send(user);
      expect(await screen.findByText(REFUSAL)).toBeInTheDocument();
    };

    await sendAgain();
    await user.type(
      screen.getByRole("textbox", { name: "Your order number" }),
      "A",
    );
    expect(screen.queryByText(REFUSAL)).not.toBeInTheDocument();

    await sendAgain();
    await user.type(
      screen.getByRole("textbox", { name: "Notes" }),
      "Call first",
    );
    expect(screen.queryByText(REFUSAL)).not.toBeInTheDocument();

    await sendAgain();
    await user.click(screen.getByRole("button", { name: "Same as last time" }));
    expect(screen.queryByText(REFUSAL)).not.toBeInTheDocument();
    expect(await quantity()).toHaveValue("2");
  });

  it("refuses a retry with changed contents and sends the next try under a new key", async () => {
    const keys: string[] = [];
    let attempts = 0;
    let orders: Order[] = [];
    const refusal =
      "An order was already received with different contents; check your orders before sending again.";
    server.use(
      http.get(`${ROOT}/page`, () => HttpResponse.json(live({ orders }))),
      http.post(`${ROOT}/basket`, priced),
      http.post(`${ROOT}/orders`, async ({ request }) => {
        const body = (await request.json()) as { key: string };
        keys.push(body.key);
        attempts += 1;
        if (attempts === 1) {
          return HttpResponse.json(
            { detail: { code: "ORDER_LINK_ORDER_CHANGED", message: refusal } },
            { status: 409 },
          );
        }
        orders = [order];
        return HttpResponse.json(
          { order_id: "o-1", number: "ZK/1", receipt_mailed: false },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "2");
    await send(user);
    expect(await screen.findByText(refusal)).toBeInTheDocument();
    expect(screen.queryByText("We have your order ZK/1")).toBeNull();

    await user.type(screen.getByRole("textbox", { name: "Notes" }), "Changed");
    await user.click(screen.getByRole("button", { name: "Send order" }));

    expect(
      await screen.findByText("We have your order ZK/1"),
    ).toBeInTheDocument();
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("offers the new earliest day when the shown one has passed", async () => {
    let earliest = "2026-11-30";
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(live({ earliest_day: earliest })),
      ),
      http.post(`${ROOT}/basket`, () =>
        HttpResponse.json({
          currency: "PLN",
          lines: [],
          total_net: "13.05",
          total_tax: "0.00",
          total_gross: "13.05",
        }),
      ),
      http.post(`${ROOT}/orders`, () => {
        earliest = "2026-12-01";
        return HttpResponse.json(
          { detail: { code: "ORDER_LINK_DAY_PASSED", message: "Passed" } },
          { status: 409 },
        );
      }),
    );
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "1");
    await send(user);

    expect(
      await screen.findByText("The order was not sent"),
    ).toBeInTheDocument();
    expect(await quantity()).toHaveValue("1");
    expect(screen.getByRole("button", { name: "Send order" })).toBeDisabled();
    await user.click(await screen.findByRole("button", { name: /^Set / }));
    expect(screen.getByRole("button", { name: "Send order" })).toBeEnabled();
  });

  it("says an order is paid once the seller has it as paid", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            orders: [{ ...order, state: "shipped", paid_in_full: true }],
          }),
        ),
      ),
    );
    open();

    expect(await screen.findByText("Paid")).toBeVisible();
  });

  it.each(["waiting", "confirmed", "shipped", "closed", "cancelled"] as const)(
    "says nothing about money on a %s order that is not paid",
    async (state) => {
      server.use(
        http.get(`${ROOT}/page`, () =>
          HttpResponse.json(live({ orders: [{ ...order, state }] })),
        ),
      );
      open();

      expect(await screen.findByText("ZK/1")).toBeInTheDocument();
      expect(screen.queryByText(/pay|paid|return/i)).not.toBeInTheDocument();
    },
  );

  it.each([
    ["refused", "refused"],
    ["withdrawn", "withdrawn"],
    ["cancelled", "cancelled"],
  ] as const)(
    "keeps the day, says when it was %s and strikes its amount",
    async (state, word) => {
      server.use(
        http.get(`${ROOT}/page`, () =>
          HttpResponse.json(
            live({
              orders: [{ ...order, state, ended_at: "2026-11-29T12:00:00Z" }],
            }),
          ),
        ),
      );
      open();

      expect(
        await screen.findByText(new RegExp(`^for .*30.* · ${word} .*29`, "i")),
      ).toBeInTheDocument();
      const struck = [...document.querySelectorAll("del")];
      expect(struck.map((node) => node.textContent)).toEqual([
        expect.stringContaining("26.10"),
      ]);
    },
  );

  it.each(["partly_shipped", "shipped", "closed"] as const)(
    "keeps the day of a %s order and leaves its amount standing",
    async (state) => {
      server.use(
        http.get(`${ROOT}/page`, () =>
          HttpResponse.json(live({ orders: [{ ...order, state }] })),
        ),
      );
      open();

      expect(await screen.findByText(/^for .*30/)).toBeInTheDocument();
      expect(document.querySelector("del")).toBeNull();
    },
  );

  it("says an order was withdrawn once the customer withdraws it", async () => {
    let state: Order["state"] = "waiting";
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(live({ orders: [{ ...order, state }] })),
      ),
      http.post(`${ROOT}/orders/o-1/withdraw`, () => {
        state = "withdrawn";
        return HttpResponse.json({ message: "The order is withdrawn" });
      }),
    );
    const user = userEvent.setup();
    open();

    await user.click(
      await screen.findByRole("button", { name: "Withdraw order" }),
    );
    // Outlined, so it reads as a button and not as more of the question.
    expect(screen.getByRole("button", { name: "Keep it" })).toHaveClass(
      "border-border",
    );
    await user.click(screen.getByRole("button", { name: "Yes, withdraw" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Order ZK/1 has been withdrawn.",
    );
  });

  it("names what the same as last time fills in, and for which day", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            last_order: {
              number: "ZK/0",
              day: "2026-11-23",
              note: null,
              lines: [
                { product_id: "p-1", name: "Jam", quantity: "2.000" },
                { product_id: "p-1", name: "Jam", quantity: "1.000" },
                { product_id: "p-9", name: "Gone", quantity: "4.000" },
              ],
            },
          }),
        ),
      ),
      http.post(`${ROOT}/basket`, priced),
    );
    const user = userEvent.setup();
    open();

    expect(
      await screen.findByText(/lines of ZK\/0 \(for .*23.*\) at today/),
    ).toBeInTheDocument();
    expect(screen.getByText("3 pcs. × Jam")).toBeInTheDocument();
    expect(screen.queryByText(/Gone/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Same as last time" }));
    expect(await quantity()).toHaveValue("3");
  });

  it("keeps the asked value beside what was confirmed differently", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            orders: [
              {
                ...order,
                state: "confirmed",
                lines: [{ ...order.lines[0], asked_quantity: "3.000" }],
                promised_date: "2026-12-01",
                confirmed_at: "2026-11-28T12:40:00Z",
              },
            ],
          }),
        ),
      ),
    );
    open();

    expect(
      await screen.findByText("Changed at confirmation"),
    ).toBeInTheDocument();
    const struck = document.querySelectorAll("del");
    expect([...struck].map((node) => node.textContent)).toContain("3 pcs.");
    expect(struck).toHaveLength(2);
  });

  it("shows a chevron on the lines toggle that turns as the lines open and close", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(live({ orders: [order] })),
      ),
    );
    const user = userEvent.setup();
    open();

    const summary = (await screen.findByText("Lines")).closest("summary");
    expect(summary).not.toBeNull();
    const details = summary?.closest("details");
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");
    expect(details).toHaveClass("group");
    const chevron = summary!.querySelector("svg.lucide-chevron-down");
    expect(chevron).not.toBeNull();
    expect(chevron).toHaveAttribute("aria-hidden", "true");
    expect(chevron).toHaveClass("group-open:rotate-180");

    await user.click(summary!);
    expect(details).toHaveAttribute("open");
    await user.click(summary!);
    expect(details).not.toHaveAttribute("open");
  });

  it("writes product units in the reader's language", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            products: [
              {
                ...content.products[0],
                min_quantity: "1.000",
                free_quantity: "6.000",
              },
            ],
            orders: [
              {
                ...order,
                state: "confirmed",
                lines: [{ ...order.lines[0], asked_quantity: "3.000" }],
              },
            ],
          }),
        ),
      ),
    );
    await act(() => i18n.changeLanguage("pl"));
    const view = open();

    expect(await screen.findByText("co najmniej 1 szt.")).toBeInTheDocument();
    expect(screen.getByText("wolne: 6 szt.")).toBeInTheDocument();
    expect(screen.getByText(/\/ szt\.$/)).toBeInTheDocument();
    expect(
      [...document.querySelectorAll("del")].map((node) => node.textContent),
    ).toContain("3 szt.");
    view.unmount();
    await act(() => i18n.changeLanguage("en"));
  });

  it("fills the last order's quantities with the reader's decimal mark", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            last_order: {
              number: "ZK/0",
              day: "2026-11-23",
              note: null,
              lines: [
                {
                  product_id: "p-1",
                  name: "Jam",
                  quantity: "2.500",
                },
              ],
            },
          }),
        ),
      ),
    );
    await act(() => i18n.changeLanguage("pl"));
    const view = open();
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole("button", { name: "Jak ostatnio" }),
    );

    expect(
      await screen.findByRole("textbox", { name: "Ilość: Jam" }),
    ).toHaveValue("2,5");
    view.unmount();
    await act(() => i18n.changeLanguage("en"));
  });

  it("copies the last order's note and shows it in the confirmation", async () => {
    const sent: unknown[] = [];
    let orders: Order[] = [];
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            orders,
            last_order: {
              number: "ZK/0",
              day: "2026-11-23",
              note: "bez rodzynek",
              lines: [
                {
                  product_id: "p-1",
                  name: "Jam",
                  quantity: "2.500",
                },
              ],
            },
          }),
        ),
      ),
      http.post(`${ROOT}/basket`, priced),
      http.post(`${ROOT}/orders`, async ({ request }) => {
        sent.push(await request.json());
        orders = [{ ...order, note: "bez rodzynek" }];
        return HttpResponse.json(
          { order_id: "o-1", number: "ZK/1", receipt_mailed: false },
          { status: 201 },
        );
      }),
    );
    await act(() => i18n.changeLanguage("pl"));
    const view = open();
    const user = userEvent.setup();

    expect(await screen.findByRole("textbox", { name: "Uwagi" })).toHaveValue(
      "",
    );
    await user.click(
      await screen.findByRole("button", { name: "Jak ostatnio" }),
    );
    expect(
      await screen.findByRole("textbox", { name: "Ilość: Jam" }),
    ).toHaveValue("2,5");
    expect(screen.getByRole("textbox", { name: "Uwagi" })).toHaveValue(
      "bez rodzynek",
    );

    await send(user, "Wyślij zamówienie");
    expect(
      await screen.findByText("Przyjęliśmy zamówienie ZK/1"),
    ).toBeInTheDocument();
    expect(sent).toEqual([
      {
        key: expect.stringMatching(/^[0-9a-f]{32}$/),
        wanted_date: "2026-11-30",
        customer_reference: null,
        note: "bez rodzynek",
        lines: [{ product_id: "p-1", quantity: "2.5" }],
      },
    ]);
    expect(screen.getByText("Uwagi")).toBeInTheDocument();
    expect(screen.getByText("bez rodzynek")).toBeInTheDocument();
    view.unmount();
    await act(() => i18n.changeLanguage("en"));
  });

  it("says nothing was changed about an order that was never confirmed", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            orders: [
              { ...order, state: "withdrawn", asked_total_gross: "26.10" },
            ],
          }),
        ),
      ),
    );
    open();

    expect(await screen.findByText("Withdrawn")).toBeInTheDocument();
    expect(screen.queryByText("Changed at confirmation")).toBeNull();
  });

  it.each([
    [
      "confirmed",
      "Confirmed",
      "The order is already confirmed, so it cannot be withdrawn",
    ],
    ["refused", "Refused", "The order is no longer waiting"],
    ["cancelled", "Cancelled", "The order is no longer waiting"],
  ] as const)(
    "keeps the refusal beside an order the seller made %s meanwhile",
    async (nextState, badge, message) => {
      let state: Order["state"] = "waiting";
      let reads = 0;
      server.use(
        http.get(`${ROOT}/page`, () => {
          reads += 1;
          return HttpResponse.json(live({ orders: [{ ...order, state }] }));
        }),
        http.post(`${ROOT}/orders/o-1/withdraw`, () => {
          state = nextState;
          return HttpResponse.json(
            {
              detail: {
                code:
                  nextState === "confirmed"
                    ? "ORDER_LINK_ORDER_CONFIRMED"
                    : "ORDER_LINK_ORDER_CLOSED",
                message,
              },
            },
            { status: 409 },
          );
        }),
      );
      const user = userEvent.setup();
      open();

      await user.click(
        await screen.findByRole("button", { name: "Withdraw order" }),
      );
      // Both answers are drawn as buttons, side by side under the question.
      const yes = screen.getByRole("button", { name: "Yes, withdraw" });
      const keep = screen.getByRole("button", { name: /keep/i });
      expect(yes).toHaveClass("border");
      expect(keep).toHaveClass("border");
      expect(keep.parentElement).toBe(yes.parentElement);
      expect(yes.parentElement?.children).toHaveLength(2);
      await user.click(yes);

      expect(await screen.findByText(badge)).toBeInTheDocument();
      await waitFor(() => expect(reads).toBeGreaterThan(1));
      expect(screen.getByRole("alert")).toHaveTextContent(message);
      expect(
        screen.queryByRole("button", { name: "Withdraw order" }),
      ).not.toBeInTheDocument();
    },
  );

  it("keeps the refusal in the just-sent view after a refetch", async () => {
    let orders: Order[] = [];
    let state: Order["state"] = "waiting";
    let reads = 0;
    server.use(
      http.get(`${ROOT}/page`, () => {
        reads += 1;
        return HttpResponse.json(
          live({ orders: orders.map((one) => ({ ...one, state })) }),
        );
      }),
      http.post(`${ROOT}/basket`, () =>
        HttpResponse.json({
          currency: "PLN",
          lines: [],
          total_net: "13.05",
          total_tax: "0.00",
          total_gross: "13.05",
        }),
      ),
      http.post(`${ROOT}/orders`, () => {
        orders = [order];
        return HttpResponse.json(
          { order_id: "o-1", number: "ZK/1", receipt_mailed: false },
          { status: 201 },
        );
      }),
      http.post(`${ROOT}/orders/o-1/withdraw`, () => {
        state = "confirmed";
        return HttpResponse.json(
          {
            detail: {
              code: "ORDER_LINK_ORDER_CONFIRMED",
              message:
                "The order is already confirmed, so it cannot be withdrawn",
            },
          },
          { status: 409 },
        );
      }),
    );
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "1");
    await send(user);
    expect(
      await screen.findByText("We have your order ZK/1"),
    ).toBeInTheDocument();
    const readsAfterSend = reads;

    await user.click(screen.getByRole("button", { name: "Withdraw order" }));
    await user.click(screen.getByRole("button", { name: "Yes, withdraw" }));

    await waitFor(() => expect(reads).toBeGreaterThan(readsAfterSend));
    const card = screen.getByRole("status");
    expect(card).not.toHaveTextContent("Waiting for confirmation");
    expect(
      within(card).getByText("Order ZK/1 is confirmed."),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The order is already confirmed, so it cannot be withdrawn",
    );
  });

  it.each([
    ["waiting", "We have your order ZK/1", true],
    ["confirmed", "Order ZK/1 is confirmed.", true],
    ["partly_shipped", "Order ZK/1 is partly sent out.", true],
    ["shipped", "Order ZK/1 has been sent out.", true],
    ["closed", "Order ZK/1 is closed.", true],
    ["refused", "Order ZK/1 was refused.", false],
    ["withdrawn", "Order ZK/1 has been withdrawn.", false],
    ["cancelled", "Order ZK/1 was cancelled.", false],
  ] as const)(
    "says in the just-sent card's heading and icon that the order is %s",
    async (state, title, accepted) => {
      server.use(
        http.get(`${ROOT}/page`, () =>
          HttpResponse.json(live({ orders: [{ ...order, state }] })),
        ),
        http.post(`${ROOT}/basket`, () =>
          HttpResponse.json({
            currency: "PLN",
            lines: [],
            total_net: "13.05",
            total_tax: "0.00",
            total_gross: "13.05",
          }),
        ),
        http.post(`${ROOT}/orders`, () =>
          HttpResponse.json(
            { order_id: "o-1", number: "ZK/1", receipt_mailed: false },
            { status: 201 },
          ),
        ),
      );
      const user = userEvent.setup();
      open();

      await user.type(await quantity(), "1");
      await send(user);

      const card = await screen.findByRole("status");
      expect(
        within(card).getByRole("heading", { name: title }),
      ).toBeInTheDocument();
      expect(
        card.querySelector(
          accepted ? ".lucide-circle-check" : ".lucide-circle-x",
        ),
      ).not.toBeNull();
      expect(
        card.querySelector(
          accepted ? ".lucide-circle-x" : ".lucide-circle-check",
        ),
      ).toBeNull();
      if (state === "waiting") {
        expect(card).toHaveTextContent("Waiting for confirmation.");
      } else {
        expect(card).not.toHaveTextContent("We have your order");
        expect(card).not.toHaveTextContent("Waiting for confirmation");
      }
    },
  );

  it("returns the sent view and the new form to their top heading", async () => {
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    let orders: Order[] = [];
    server.use(
      http.get(`${ROOT}/page`, () => HttpResponse.json(live({ orders }))),
      http.post(`${ROOT}/basket`, () =>
        HttpResponse.json({
          currency: "PLN",
          lines: [],
          total_net: "13.05",
          total_tax: "0.00",
          total_gross: "13.05",
        }),
      ),
      http.post(`${ROOT}/orders`, () => {
        orders = [order];
        return HttpResponse.json(
          { order_id: "o-1", number: "ZK/1", receipt_mailed: true },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "1");
    await send(user);

    const sentHeading = await screen.findByRole("heading", {
      name: "We have your order ZK/1",
    });
    expect(sentHeading).toHaveFocus();
    expect(sentHeading).toHaveAttribute("tabindex", "-1");
    expect(scroll).toHaveBeenCalled();

    scroll.mockClear();
    await user.click(
      screen.getByRole("button", { name: "Send another order" }),
    );

    const formHeading = await screen.findByRole("heading", { name: "Offer" });
    expect(formHeading).toHaveFocus();
    expect(formHeading).toHaveAttribute("tabindex", "-1");
    expect(scroll).toHaveBeenCalled();
    scroll.mockRestore();
  });

  it("promises confirmation by e-mail only when a mail can be sent", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(live({ can_email: false })),
      ),
    );
    open();

    expect(
      await screen.findByText(
        /the seller will confirm the quantities and the day by phone or another way, and the confirmation also shows on this page/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/by e-mail/)).not.toBeInTheDocument();
    expect(await quantity()).toBeInTheDocument();
  });

  it("shows the e-mail promise when a mail can be sent", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(live({ can_email: true })),
      ),
    );
    open();

    expect(
      await screen.findByText(
        /we will confirm quantities and the day by e-mail and on this page/,
      ),
    ).toBeInTheDocument();
  });

  it.each([
    [true, "comes by e-mail", "phone or another way"],
    [false, "phone or another way", "by e-mail"],
  ] as const)(
    "says the waiting order's confirmation comes by e-mail only when mailed is %s",
    async (mailed, shown, hidden) => {
      server.use(
        http.get(`${ROOT}/page`, () =>
          HttpResponse.json(live({ orders: [order] })),
        ),
        http.post(`${ROOT}/basket`, () =>
          HttpResponse.json({
            currency: "PLN",
            lines: [],
            total_net: "13.05",
            total_tax: "0.00",
            total_gross: "13.05",
          }),
        ),
        http.post(`${ROOT}/orders`, () =>
          HttpResponse.json(
            { order_id: "o-1", number: "ZK/1", receipt_mailed: mailed },
            { status: 201 },
          ),
        ),
      );
      const user = userEvent.setup();
      open();

      await user.type(await quantity(), "1");
      await send(user);

      const card = await screen.findByRole("status");
      expect(card).toHaveTextContent(shown);
      expect(card).not.toHaveTextContent(hidden);
    },
  );

  it("sends the current link from a replaced one, asking for nothing", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json({ ...live(), status: "replaced", content: null }),
      ),
      http.post(`${ROOT}/resend`, () => HttpResponse.json({ message: "Sent" })),
    );
    const user = userEvent.setup();
    open();

    await user.click(
      await screen.findByRole("button", { name: "Send the current link" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent("Sent.");
    expect(screen.queryByText("Corner Cafe")).not.toBeInTheDocument();
  });

  it("ends each sentence about days with one full stop", async () => {
    server.use(http.get(`${ROOT}/page`, () => HttpResponse.json(live())));
    // Polish weekday names and German dates end in a dot of their own.
    for (const lang of ["pl", "de"]) {
      await act(() => i18n.changeLanguage(lang));
      const view = open();
      const hint = await screen.findByText(/12:00/);
      expect(hint.textContent).not.toContain("..");
      view.unmount();
    }
    await act(() => i18n.changeLanguage("en"));
  });

  it("paints the page with the seller's profile palette", async () => {
    const seller = {
      ...live().seller,
      theme: { "--color-primary-700": "4 120 87" },
    };
    server.use(
      http.get(`${ROOT}/page`, () => HttpResponse.json({ ...live(), seller })),
    );
    const view = open();

    await quantity();
    expect(
      document.documentElement.style.getPropertyValue("--color-primary-700"),
    ).toBe("4 120 87");
    view.unmount();
    expect(
      document.documentElement.style.getPropertyValue("--color-primary-700"),
    ).toBe("");
  });

  it("centres each quantity field with its row text", async () => {
    server.use(http.get(`${ROOT}/page`, () => HttpResponse.json(live())));
    open();

    const field = await quantity();
    const row = field.closest("li");
    expect(row).toHaveClass("items-center");
    expect(field.closest(".col-start-2")).not.toHaveClass("row-span-5");
  });

  it("asks crawlers not to index the page while it is open", async () => {
    server.use(http.get(`${ROOT}/page`, () => HttpResponse.json(live())));
    const view = open();

    await quantity();
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex",
    );

    view.unmount();
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });

  it("sends nothing until the customer has chosen the day", async () => {
    let attempts = 0;
    server.use(
      http.get(`${ROOT}/page`, () => HttpResponse.json(live())),
      http.post(`${ROOT}/basket`, priced),
      http.post(`${ROOT}/orders`, () => {
        attempts += 1;
        return refused();
      }),
    );
    const user = userEvent.setup();
    open();
    await user.type(await quantity(), "2");

    const day = screen.getByRole("combobox");
    expect(day).toHaveValue("");
    expect(day).toBeRequired();
    await user.click(screen.getByRole("button", { name: "Send order" }));
    expect(day).toBeInvalid();
    expect(attempts).toBe(0);

    await send(user);
    expect(await screen.findByText(REFUSAL)).toBeInTheDocument();
    expect(attempts).toBe(1);
  });

  it("asks a private person for no order number of their own", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(live({ is_consumer: true })),
      ),
    );
    open();

    expect(
      await screen.findByRole("textbox", { name: "Notes" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Your order number" }),
    ).not.toBeInTheDocument();
  });

  it("says what to type above the offer and labels each quantity box", async () => {
    server.use(http.get(`${ROOT}/page`, () => HttpResponse.json(live())));
    open();

    const field = await quantity();
    const instruction = screen.getByText(
      "Enter a quantity next to what you want.",
    );
    expect(instruction.compareDocumentPosition(field)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      within(field.closest("li")!).getByText("Quantity", { selector: "label" }),
    ).toBeInTheDocument();
  });

  it("heads no group when the offer has a single category", async () => {
    server.use(http.get(`${ROOT}/page`, () => HttpResponse.json(live())));
    open();

    await quantity();
    expect(screen.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
  });

  it("knows nothing about an address with no token", async () => {
    open("/public/order");

    expect(
      await screen.findByText("This link does not work"),
    ).toBeInTheDocument();
  });

  it("dates a handed-over order without repeating its state beside the day", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            orders: [{ ...order, state: "shipped", shipped_on: "2026-11-30" }],
          }),
        ),
      ),
    );
    open();

    expect(
      await screen.findByText(/^for .* · on Mon, Nov 30$/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/sent out/)).toBeNull();
  });

  it("writes the year of an order handed over in an earlier one", async () => {
    vi.setSystemTime(new Date("2028-01-20T12:00:00Z"));
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            orders: [{ ...order, state: "shipped", shipped_on: "2026-11-30" }],
          }),
        ),
      ),
    );
    open();

    expect(
      await screen.findByText(/^for .* · on Mon, Nov 30, 2026$/),
    ).toBeInTheDocument();
  });
});

describe("a date on the page of a seller outside the United States", () => {
  it("puts the day before the month and spells the month", async () => {
    const page = live({
      orders: [{ ...order, state: "shipped", shipped_on: "2026-11-30" }],
    });
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json({
          ...page,
          seller: { ...page.seller, country: "GB" },
        }),
      ),
    );
    open();

    expect(
      await screen.findByText(/^for .* · on Mon,? 30 Nov$/),
    ).toBeInTheDocument();
  });
});

describe("an order still waiting on the customer's page", () => {
  const mine: Order = {
    ...order,
    wanted_date: "2026-12-04",
    customer_reference: "PO-7",
    note: "No raisins",
  };

  /** The page over `orders`, with whatever is sent recorded. */
  function serve(orders: () => Order[], changes: Partial<Content> = {}) {
    const sends: Record<string, unknown>[] = [];
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(live({ ...changes, orders: orders() })),
      ),
      http.post(`${ROOT}/basket`, priced),
      http.post(`${ROOT}/orders`, async ({ request }) => {
        sends.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(
          { order_id: "o-2", number: "ZK/2", receipt_mailed: false },
          { status: 201 },
        );
      }),
    );
    return sends;
  }

  const change = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(await screen.findByRole("button", { name: "Change order" }));

  const precedes = (first: Element, second: Element) =>
    Boolean(
      first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
    );

  it("stands above the offer, and the answered orders below it", async () => {
    serve(() => [
      mine,
      { ...order, id: "o-0", number: "ZK/0", state: "shipped" },
    ]);
    open();

    const offer = await screen.findByRole("heading", { name: "Offer" });
    expect(precedes(screen.getByText("ZK/1"), offer)).toBe(true);
    expect(precedes(offer, screen.getByText("ZK/0"))).toBe(true);
    expect(
      screen.getByRole("heading", { name: "Other orders" }),
    ).toBeInTheDocument();
  });

  it("is changed with its quantities, day and notes, as one order replacing it", async () => {
    let orders = [mine];
    const sends = serve(() => orders);
    const user = userEvent.setup();
    open();

    await change(user);

    expect(
      screen.getByRole("heading", { name: "Changing order ZK/1" }),
    ).toHaveFocus();
    expect(await quantity()).toHaveValue("2");
    expect(screen.getByRole("combobox", { name: "Wanted day" })).toHaveValue(
      "2026-12-04",
    );
    expect(screen.getByDisplayValue("PO-7")).toBeInTheDocument();
    expect(screen.getByDisplayValue("No raisins")).toBeInTheDocument();
    expect(
      screen.queryByText(/Still waiting for confirmation/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Change order" }),
    ).not.toBeInTheDocument();

    orders = [
      { ...mine, id: "o-2", number: "ZK/2" },
      { ...mine, state: "withdrawn" },
    ];
    await user.click(
      screen.getByRole("button", { name: "Send the changed order" }),
    );

    expect(
      await screen.findByText(
        "It replaces order ZK/1, which is now withdrawn.",
      ),
    ).toBeInTheDocument();
    expect(sends).toEqual([
      {
        key: expect.any(String),
        replaces: "o-1",
        wanted_date: "2026-12-04",
        customer_reference: "PO-7",
        note: "No raisins",
        lines: [{ product_id: "p-1", quantity: "2" }],
      },
    ]);
  });

  it("is named before a second order is sent on top of it", async () => {
    const sends = serve(() => [mine]);
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "1");

    expect(
      screen.getByText(/Still waiting for confirmation: ZK\/1 \(.*4/),
    ).toHaveTextContent("What you send now comes on top of it.");
    await send(user);
    await waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]).not.toHaveProperty("replaces");
  });

  it("stays as it was when the change is dropped", async () => {
    serve(() => [mine]);
    const user = userEvent.setup();
    open();

    await change(user);
    await user.click(
      screen.getByRole("button", { name: "Keep the order as it was" }),
    );

    expect(await quantity()).toHaveValue("");
    expect(screen.queryByDisplayValue("No raisins")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Offer" })).toHaveFocus();
    expect(
      screen.getByRole("button", { name: "Change order" }),
    ).toBeInTheDocument();
  });

  it("gives back the unsent new order when the change is dropped", async () => {
    serve(() => [mine]);
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "4");
    await user.type(
      screen.getByRole("textbox", { name: /Notes/ }),
      "Back door",
    );
    await change(user);
    expect(await quantity()).toHaveValue("2");
    await user.click(
      screen.getByRole("button", { name: "Keep the order as it was" }),
    );

    expect(await quantity()).toHaveValue("4");
    expect(screen.getByDisplayValue("Back door")).toBeInTheDocument();
  });

  it("gives back the unsent new order after the changed one is sent", async () => {
    let orders = [mine];
    serve(() => orders);
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "4");
    await change(user);
    orders = [{ ...mine, id: "o-2", number: "ZK/2" }];
    await user.click(
      screen.getByRole("button", { name: "Send the changed order" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Send another order" }),
    );

    expect(await quantity()).toHaveValue("4");
    expect(screen.queryByDisplayValue("No raisins")).not.toBeInTheDocument();
  });

  it("opens an empty form once the new order was sent", async () => {
    let orders: Order[] = [];
    const sends = serve(() => orders);
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "4");
    orders = [{ ...mine, id: "o-2", number: "ZK/2" }];
    await send(user);
    await user.click(
      await screen.findByRole("button", { name: "Send another order" }),
    );

    expect(sends).toHaveLength(1);
    expect(await quantity()).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Wanted day" })).toHaveValue(
      "",
    );
  });

  it("does not give back an order that arrived while another was being changed", async () => {
    let orders = [mine];
    serve(() => orders);
    let arrive = () => {};
    const held = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    server.use(
      http.post(`${ROOT}/orders`, async () => {
        await held;
        orders = [mine, { ...mine, id: "o-2", number: "ZK/2" }];
        return HttpResponse.json(
          { order_id: "o-2", number: "ZK/2", receipt_mailed: false },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "4");
    await send(user);
    await user.click(screen.getByRole("button", { name: "Change order" }));
    arrive();
    expect(await screen.findByText("ZK/2")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Keep the order as it was" }),
    );

    expect(await quantity()).toHaveValue("");
  });

  /** A send whose answer is held until `arrive` is called, with its keys. */
  function slowSend(onArrived: () => void = () => {}) {
    const keys: string[] = [];
    let arrive = () => {};
    const held = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    server.use(
      http.post(`${ROOT}/orders`, async ({ request }) => {
        keys.push(((await request.json()) as { key: string }).key);
        if (keys.length === 1) await held;
        onArrived();
        return HttpResponse.json(
          { order_id: "o-2", number: "ZK/2", receipt_mailed: false },
          { status: 201 },
        );
      }),
    );
    return { keys, arrive: () => arrive() };
  }

  it("keeps what was typed after a send was made, when that send arrives during a change", async () => {
    let orders = [mine];
    serve(() => orders);
    const { keys, arrive } = slowSend(() => {
      orders = [mine, { ...mine, id: "o-2", number: "ZK/2" }];
    });
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "4");
    await send(user);
    await user.clear(await quantity());
    await user.type(await quantity(), "5");
    await user.click(screen.getByRole("button", { name: "Change order" }));
    arrive();
    expect(await screen.findByText("ZK/2")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Keep the order as it was" }),
    );

    expect(await quantity()).toHaveValue("5");
    await user.click(screen.getByRole("button", { name: "Send order" }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("empties the form given back when the order it shows arrives afterwards", async () => {
    serve(() => [mine]);
    const { arrive } = slowSend();
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "4");
    await send(user);
    await user.click(screen.getByRole("button", { name: "Change order" }));
    await user.click(
      screen.getByRole("button", { name: "Keep the order as it was" }),
    );
    expect(await quantity()).toHaveValue("4");
    arrive();

    await waitFor(async () => expect(await quantity()).toHaveValue(""));
  });

  it("gives back the key a refused retry was moved to, not the spent one", async () => {
    serve(() => [mine]);
    const keys: string[] = [];
    server.use(
      http.post(
        `${ROOT}/orders`,
        async ({ request }) => {
          keys.push(((await request.json()) as { key: string }).key);
          return HttpResponse.json(
            {
              detail: {
                code: "ORDER_LINK_ORDER_CHANGED",
                message: "An order was already received",
              },
            },
            { status: 409 },
          );
        },
        { once: true },
      ),
      http.post(`${ROOT}/orders`, async ({ request }) => {
        keys.push(((await request.json()) as { key: string }).key);
        return HttpResponse.json(
          { order_id: "o-2", number: "ZK/2", receipt_mailed: false },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "4");
    await send(user);
    await screen.findByRole("alert");
    await change(user);
    await user.click(
      screen.getByRole("button", { name: "Keep the order as it was" }),
    );
    await user.click(screen.getByRole("button", { name: "Send order" }));

    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("is sent again under its first key when a lost answer is retried after a change", async () => {
    serve(() => [mine]);
    const keys: unknown[] = [];
    server.use(
      http.post(`${ROOT}/orders`, async ({ request }) => {
        keys.push(((await request.json()) as { key: string }).key);
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "4");
    await send(user);
    await screen.findByRole("alert");
    await change(user);
    await user.click(
      screen.getByRole("button", { name: "Keep the order as it was" }),
    );
    await user.click(screen.getByRole("button", { name: "Send order" }));

    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).toBe(keys[0]);
  });

  it("answered meanwhile is not doubled unless the customer asks for a new order", async () => {
    let state: Order["state"] = "waiting";
    const sends = serve(() => [{ ...mine, state }]);
    server.use(
      http.post(
        `${ROOT}/orders`,
        () => {
          state = "confirmed";
          return HttpResponse.json(
            {
              detail: {
                code: "ORDER_LINK_ORDER_CONFIRMED",
                message:
                  "The order is already confirmed, so it cannot be withdrawn",
              },
            },
            { status: 409 },
          );
        },
        { once: true },
      ),
    );
    const user = userEvent.setup();
    open();

    await change(user);
    await user.click(
      screen.getByRole("button", { name: "Send the changed order" }),
    );

    expect(
      await screen.findByRole("heading", {
        name: "Order ZK/1 cannot be changed",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send order" })).toBeDisabled();
    expect(
      screen.queryByText(/so it cannot be withdrawn/),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Continue as a new order" }),
    );
    expect(await quantity()).toHaveValue("2");
    await user.click(screen.getByRole("button", { name: "Send order" }));

    await waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]).not.toHaveProperty("replaces");
    expect(sends[0]).toMatchObject({ note: "No raisins" });
  });

  it("says what of it the offer no longer holds, and that its day has gone", async () => {
    serve(() => [
      {
        ...mine,
        wanted_date: "2026-11-27",
        lines: [
          ...mine.lines,
          { ...mine.lines[0], product_id: "p-gone", name: "Honey" },
        ],
      },
    ]);
    const user = userEvent.setup();
    open();

    await change(user);

    expect(
      screen.getByText("Left out, because it is not on offer now: Honey."),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "cannot be chosen any more. Pick another day.",
    );
    expect(
      screen.queryByText("Your order was not sent"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Send the changed order" }),
    ).toBeDisabled();
  });

  it("keeps the reason a withdrawal was refused above the offer", async () => {
    let state: Order["state"] = "waiting";
    serve(() => [{ ...mine, state }]);
    server.use(
      http.post(`${ROOT}/orders/o-1/withdraw`, () => {
        state = "confirmed";
        return HttpResponse.json(
          {
            detail: {
              code: "ORDER_LINK_ORDER_CONFIRMED",
              message: "Already confirmed",
            },
          },
          { status: 409 },
        );
      }),
    );
    const user = userEvent.setup();
    open();

    await user.click(
      await screen.findByRole("button", { name: "Withdraw order" }),
    );
    await user.click(screen.getByRole("button", { name: "Yes, withdraw" }));

    expect(await screen.findByText("Confirmed")).toBeInTheDocument();
    expect(
      precedes(
        screen.getByRole("alert"),
        screen.getByRole("heading", { name: "Offer" }),
      ),
    ).toBe(true);
  });

  it("can be changed from the card shown right after sending", async () => {
    let orders: Order[] = [];
    serve(() => orders);
    const user = userEvent.setup();
    open();

    await user.type(await quantity(), "2");
    orders = [{ ...mine, id: "o-2", number: "ZK/2" }];
    await send(user);
    await screen.findByText("We have your order ZK/2");
    await change(user);

    expect(
      screen.getByRole("heading", { name: "Changing order ZK/2" }),
    ).toHaveFocus();
    expect(await quantity()).toHaveValue("2");
    expect(screen.getByDisplayValue("No raisins")).toBeInTheDocument();
  });
});

describe("goods that are not in stock yet", () => {
  it("are on order from the day the server names, and plainly on order without one", async () => {
    const [jam] = content.products;
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            products: [
              { ...jam, in_stock: false, available_from: "2026-12-05" },
              { ...jam, product_id: "p-2", name: "Plum", in_stock: false },
              { ...jam, product_id: "p-3", name: "Pear" },
            ],
          }),
        ),
      ),
    );
    open();

    const row = (name: string) =>
      screen.getByRole("textbox", { name: `Quantity: ${name}` }).closest("li")!;
    await quantity();
    expect(within(row("Jam")).getByText("on order")).toBeInTheDocument();
    expect(within(row("Jam")).getByText("from Sat, Dec 5")).toBeInTheDocument();
    expect(within(row("Plum")).getByText("on order")).toBeInTheDocument();
    expect(within(row("Plum")).queryByText(/^from/)).not.toBeInTheDocument();
    expect(within(row("Pear")).getByText("available now")).toBeInTheDocument();
  });

  it("say on an ordered line when they are due", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            orders: [
              {
                ...order,
                state: "confirmed",
                lines: [{ ...order.lines[0], expected_on: "2026-12-05" }],
              },
            ],
          }),
        ),
      ),
    );
    open();

    expect(
      await screen.findByText("Waiting for goods: from Sat, Dec 5"),
    ).toBeInTheDocument();
  });
});

describe("the documents of an order", () => {
  const confirmed: Order = {
    ...order,
    number: "ZK/2026/7",
    state: "partly_shipped",
    packing_lists: [
      { document_id: "d-1", number: "WZ/1" },
      { document_id: "d-2", number: "WZ/2" },
    ],
  };

  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => "blob:pdf");
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("are saved as files, fetched with the link's token in a header only", async () => {
    const asked: { url: string; token: string | null }[] = [];
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(`${this.href} ${this.download}`);
    });
    const pdf = ({ request }: { request: Request }) => {
      asked.push({
        url: request.url,
        token: request.headers.get("X-Order-Link"),
      });
      return new HttpResponse("%PDF-1.7", {
        headers: { "Content-Type": "application/pdf" },
      });
    };
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({
            orders: [confirmed, { ...order, id: "o-2", number: "ZK/8" }],
          }),
        ),
      ),
      http.get(`${ROOT}/orders/:id/confirmation`, pdf),
      http.get(`${ROOT}/orders/:id/packing-lists/:document`, pdf),
    );
    const user = userEvent.setup();
    open();

    await user.click(
      await screen.findByRole("button", {
        name: "Confirmation (PDF), ZK/2026/7",
      }),
    );
    await waitFor(() => expect(saved).toHaveLength(1));
    await user.click(
      screen.getByRole("button", { name: "Packing slip (PDF), WZ/2" }),
    );
    await waitFor(() => expect(saved).toHaveLength(2));

    expect(saved).toEqual([
      "blob:pdf Confirmation ZK-2026-7.pdf",
      "blob:pdf Packing slip WZ-2.pdf",
    ]);
    expect(asked.map(({ url }) => new URL(url).pathname)).toEqual([
      "/public/order-link/orders/o-1/confirmation",
      "/public/order-link/orders/o-1/packing-lists/d-2",
    ]);
    for (const { url, token } of asked) {
      expect(token).toBe("tok-1");
      expect(url).not.toContain("tok-1");
    }
    // A waiting order has no document yet.
    expect(screen.getAllByRole("button", { name: /PDF/ })).toHaveLength(3);
  });

  it("keep the packing slips of what left before the rest was cancelled", async () => {
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(
          live({ orders: [{ ...confirmed, state: "cancelled" }] }),
        ),
      ),
    );
    open();

    expect(
      await screen.findByRole("button", { name: "Packing slip (PDF), WZ/1" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Packing slip (PDF), WZ/2" }),
    ).toBeEnabled();
    // The server refuses the confirmation of a cancelled order.
    expect(
      screen.queryByRole("button", { name: /^Confirmation/ }),
    ).not.toBeInTheDocument();
  });

  it("read the server's refusal under the button that was pressed", async () => {
    // jsdom's Blob cannot read itself; every browser's can.
    Blob.prototype.text = function (this: Blob) {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsText(this);
      });
    };
    server.use(
      http.get(`${ROOT}/page`, () =>
        HttpResponse.json(live({ orders: [confirmed] })),
      ),
      http.get(`${ROOT}/orders/:id/confirmation`, () =>
        HttpResponse.json(
          { detail: { code: "X", message: "This order is not here" } },
          { status: 404 },
        ),
      ),
    );
    const user = userEvent.setup();
    open();

    await user.click(
      await screen.findByRole("button", { name: /^Confirmation/ }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This order is not here",
    );
  });
});
