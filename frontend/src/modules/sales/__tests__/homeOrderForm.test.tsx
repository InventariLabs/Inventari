import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { ModulesProvider } from "@/contexts/ModulesContext";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { signInWith, signOut } from "@/test/auth";
import { withLanguage } from "@/test/mocks/i18n";
import { server } from "@/test/mocks/server";
import { withModules } from "@/test/moduleList";

import de from "../i18n/de.json";
import en from "../i18n/en.json";
import es from "../i18n/es.json";
import fr from "../i18n/fr.json";
import pl from "../i18n/pl.json";
import pt from "../i18n/pt.json";
import NewOrderPage from "../pages/NewOrderPage";

const profile = vi.hoisted(() => ({ seed: "food_home" }));
vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => ({ id: profile.seed, seed_profile: profile.seed }),
}));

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

const PARTNER_ID = "44444444-4444-4444-8444-444444444444";
const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";

const sent: Record<string, unknown>[] = [];

function serve({
  days = null,
  discount = "0",
}: { days?: number | null; discount?: string } = {}) {
  server.use(
    http.get("/api/v1/partners/:id", () =>
      HttpResponse.json({ id: PARTNER_ID, name: "Anna", type: "CUSTOMER" }),
    ),
    http.get("/api/v1/sales/partners/:id/terms", () =>
      HttpResponse.json({
        payment_terms_days: days,
        delivery_address: "Back door",
      }),
    ),
    http.get("/api/v1/sales/partners/:id/as-last-time", () =>
      HttpResponse.json({
        lines: [
          {
            product_template_id: PRODUCT_ID,
            name: "Sourdough",
            quantity: "2",
            discount_percent: discount,
          },
        ],
      }),
    ),
    http.get("/api/v1/sales/rate", () =>
      HttpResponse.json({ exchange_rate: "4.30" }),
    ),
    http.get("/api/v1/sales/supply", () =>
      HttpResponse.json({
        available: "1.000",
        unit: null,
        sources: [
          {
            source_type: "run",
            source_id: "r-1",
            number: "B/7",
            day: "2026-06-01",
            free: "5.000",
          },
        ],
        can_plan_run: true,
      }),
    ),
    http.post("/api/v1/sales/orders", async ({ request }) => {
      sent.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ id: "o-1" }, { status: 201 });
    }),
  );
}

function open() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ModulesProvider>
        <MemoryRouter
          initialEntries={[
            `/sales/orders/new?partner_id=${PARTNER_ID}&as_last_time=1`,
          ]}
        >
          <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
            <NewOrderPage />
          </PageHeaderContext.Provider>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const fold = () => screen.getByTestId("sales-new-more-toggle");
const inFold = (label: string) =>
  screen.getByTestId("sales-new-more").contains(screen.getByLabelText(label));

async function saved(user: ReturnType<typeof userEvent.setup>) {
  const save = screen.getByRole("button", { name: "Save and confirm" });
  await waitFor(() => expect(save).toBeEnabled());
  await user.click(save);
  await waitFor(() => expect(sent).toHaveLength(1));
  return sent[0];
}

beforeEach(() => {
  profile.seed = "food_home";
  sent.length = 0;
  signInWith(["sales:read", "sales:write"]);
  withModules("sales", "partners");
  serve();
});

afterEach(() => signOut());

describe("the new order form of a home", () => {
  it("shows what a baker needs and folds the rest", async () => {
    open();
    for (const label of ["For when", "Collected or delivered?", "Note"])
      expect(inFold(label)).toBe(false);
    for (const label of [
      "Customer's order number",
      "Days to pay",
      "Offer valid until",
      "Currency",
      "Give a discount on a product",
      "Urgent",
    ])
      expect(inFold(label)).toBe(true);
    expect(screen.queryByLabelText("Discount %")).toBeNull();
    expect(screen.getByTestId("sales-new-more")).not.toHaveAttribute("open");
  });

  it("asks for the address only of a delivered order, and saves none for a collected one", async () => {
    const user = open();
    expect(screen.queryByLabelText("Delivery address")).toBeNull();
    const how = screen.getByLabelText("Collected or delivered?");
    await user.selectOptions(how, "delivery");
    await user.type(screen.getByLabelText("Delivery address"), "Lipowa 3");
    await user.selectOptions(how, "pickup");
    expect(screen.queryByLabelText("Delivery address")).toBeNull();

    expect((await saved(user)).delivery_address).toBeNull();
  });

  it("sends the typed address of a delivered order", async () => {
    const user = open();
    await user.selectOptions(
      screen.getByLabelText("Collected or delivered?"),
      "delivery",
    );
    await user.type(screen.getByLabelText("Delivery address"), "Lipowa 3");
    expect(await saved(user)).toMatchObject({
      fulfillment: "delivery",
      delivery_address: "Lipowa 3",
    });
  });

  it.each([14, 0])(
    "names the customer's %i days to pay while folded",
    async (days) => {
      serve({ days });
      open();
      await waitFor(() =>
        expect(fold()).toHaveTextContent(`Days to pay: ${days}`),
      );
    },
  );

  it("says so when the customer's days to pay cannot be read", async () => {
    server.use(
      http.get("/api/v1/sales/partners/:id/terms", () =>
        HttpResponse.json({ detail: "down" }, { status: 500 }),
      ),
    );
    open();
    await waitFor(() =>
      expect(fold()).toHaveTextContent("Days to pay: could not be read"),
    );
  });

  it("names every folded value that the order is saved with", async () => {
    const user = open();
    fireEvent.change(screen.getByLabelText("Customer's order number"), {
      target: { value: "REF-1" },
    });
    fireEvent.change(screen.getByLabelText("Offer valid until"), {
      target: { value: "2026-06-30" },
    });
    await user.selectOptions(screen.getByLabelText("Currency"), "EUR");
    await user.click(screen.getByLabelText("Urgent"));

    await waitFor(() => expect(fold()).toHaveTextContent("Rate: 4.3"));
    expect(fold()).toHaveTextContent("Urgent");
    expect(fold()).toHaveTextContent("Customer's order number: REF-1");
    expect(fold()).toHaveTextContent(/Offer valid until: .*2026/);
    expect(fold()).toHaveTextContent("Currency: EUR");

    fireEvent.change(screen.getByLabelText("Days to pay"), {
      target: { value: "400" },
    });
    expect(fold()).toHaveTextContent(
      "Days to pay: A whole number from 0 to 365",
    );
  });

  it("shows the discount the last order brings, and drops it with its field", async () => {
    serve({ discount: "10" });
    const user = open();
    expect(await screen.findByLabelText("Discount %")).toHaveValue("10");

    await user.click(screen.getByLabelText("Give a discount on a product"));
    expect(screen.queryByLabelText("Discount %")).toBeNull();
    const [line] = (await saved(user)).lines as Record<string, unknown>[];
    expect(line.discount_percent).toBe("0");
  });

  it.each([
    ["en", en],
    ["pl", pl],
    ["de", de],
    ["fr", fr],
    ["es", es],
    ["pt", pt],
  ] as const)("uses plain words in %s", async (language, catalog) => {
    await withLanguage(language, async () => {
      const user = open();
      const rest = await screen.findByRole("button", { name: /B\/7/ });
      const [batchOf] = catalog.supply.home.run.split("{{date}}");
      expect(rest).toHaveTextContent(batchOf.trim());
      await user.click(rest);
      await user.selectOptions(
        screen.getByLabelText(catalog.new.home.fulfillment),
        "delivery",
      );
      expect(document.body).not.toHaveTextContent(
        /\bWZ\b|back-?order|\bsource|źród|rückstand|quelle|reliquat|\borigen|\bfuente|\borigem|\bfonte/i,
      );
    });
  });
});

describe("the rate of an order in another currency", () => {
  // English writes thousands with a comma, so its text is not turned into 1.25.
  it.each([
    ["pl", pl, "4,30", "4.30"],
    ["en", en, "1,250", "1,250"],
  ] as const)(
    "is sent as %s reads the typed number",
    async (language, catalog, typed, read) => {
      await withLanguage(language, async () => {
        const user = open();
        await screen.findByRole("button", { name: /B\/7/ });
        await user.selectOptions(
          screen.getByLabelText(catalog.new.currency),
          "EUR",
        );
        fireEvent.change(await screen.findByLabelText(catalog.new.rate), {
          target: { value: typed },
        });
        const save = screen.getByRole("button", {
          name: catalog.new.saveAndConfirm,
        });
        await waitFor(() => expect(save).toBeEnabled());
        await user.click(save);
        await waitFor(() =>
          expect(sent).toMatchObject([{ exchange_rate: read }]),
        );
      });
    },
  );

  it("starts from the last rate as German writes it and sends the same one", async () => {
    server.use(
      http.get("/api/v1/sales/rate", () =>
        HttpResponse.json({ exchange_rate: "4.125" }),
      ),
    );
    await withLanguage("de", async () => {
      const user = open();
      await screen.findByRole("button", { name: /B\/7/ });
      await user.selectOptions(screen.getByLabelText(de.new.currency), "EUR");
      const rate = await screen.findByLabelText(de.new.rate);
      await waitFor(() => expect(rate).toHaveValue("4,125"));
      const save = screen.getByRole("button", { name: de.new.saveAndConfirm });
      await waitFor(() => expect(save).toBeEnabled());
      await user.click(save);
      await waitFor(() =>
        expect(sent).toMatchObject([{ exchange_rate: "4.125" }]),
      );
    });
  });
});

describe("the new order form of a business", () => {
  it("keeps every field in view and takes the customer's address", async () => {
    profile.seed = "equipment_wms";
    serve({ days: 14 });
    const user = open();
    for (const label of [
      "Delivery date",
      "Customer's order number",
      "Days to pay",
      "Offer valid until",
      "Hand-over",
      "Urgent",
      "Delivery address",
      "Note",
      "Currency",
      "Discount %",
    ])
      expect(await screen.findByLabelText(label)).toBeInTheDocument();
    expect(screen.queryByTestId("sales-new-more")).toBeNull();
    expect(screen.getByText("Lines")).toBeInTheDocument();
    expect(await saved(user)).not.toHaveProperty("delivery_address");
  });
});
