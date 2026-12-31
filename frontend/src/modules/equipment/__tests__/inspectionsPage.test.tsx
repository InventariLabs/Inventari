import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  beforeAll,
} from "vitest";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { formatDate } from "@/utils/helpers";
import { mockPhoneViewport } from "@/test/viewport";
import { addMonths } from "@/modules/equipment/lib/inspectionDates";
import InspectionsPage from "@/modules/equipment/pages/InspectionsPage";
import { loadCalendar } from "@/components/ui/DateCalendar";

// The calendar is fetched apart from the screen; these tests open it at once.
beforeAll(async () => {
  await loadCalendar();
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

function term(id: string, over: Record<string, unknown> = {}) {
  return {
    plan_id: "plan-1",
    plan_name: "Boiler service",
    plan_category_id: "cat-1",
    plan_category_name: "Heating",
    plan_category_code: null,
    interval_months: 12,
    usual_performer: "Ace Heating",
    item_id: id,
    item_name: `Boiler ${id}`,
    serial_number: null,
    asset_tag: null,
    status: "AVAILABLE",
    location_id: null,
    location_name: null,
    due_date: "2026-01-10",
    days_left: -5,
    failed: false,
    ...over,
  };
}

const TERMS = [term("a"), term("b", { days_left: 12, due_date: "2026-02-01" })];

let termQueries: URLSearchParams[] = [];
let records: FormData[] = [];

function serveTerms(items: ReturnType<typeof term>[] = TERMS) {
  server.use(
    http.get("/api/v1/equipment/inspections/terms", ({ request }) => {
      termQueries.push(new URL(request.url).searchParams);
      return HttpResponse.json({
        ...onePage(items),
        counts: { all: items.length, overdue: 1, soon: 1, later: 0 },
      });
    }),
  );
}

function serveRecords(
  answer: (attempt: number) => Record<string, unknown> = () => ({
    success_count: 1,
    errors: [],
  }),
) {
  server.use(
    http.post("/api/v1/equipment/inspections/records", async ({ request }) => {
      records.push(await request.formData());
      return HttpResponse.json(answer(records.length));
    }),
  );
}

function PageHeaderHost({ children }: { children: React.ReactNode }) {
  const [data, setData] = React.useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      {data.actions ? <div>{data.actions}</div> : null}
      {children}
    </PageHeaderContext.Provider>
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter initialEntries={["/equipment/inspections"]}>
          <PageHeaderHost>
            <InspectionsPage />
          </PageHeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
}

async function openRecordFor(name: string) {
  await userEvent.click(
    await screen.findByRole("button", {
      name: `Record inspection: ${name}, Boiler service`,
    }),
  );
  return screen.findByRole("dialog");
}

const save = (dialog: HTMLElement) =>
  userEvent.click(
    within(dialog).getByRole("button", { name: "Record inspection" }),
  );

beforeEach(() => {
  termQueries = [];
  records = [];
  signInWith(["equipment:read", "equipment:write", "items:read"]);
  server.use(
    http.get("/api/v1/modules/my", () =>
      HttpResponse.json(["core", "equipment"]),
    ),
  );
  serveTerms();
  serveRecords();
});

afterEach(() => {
  signOut();
  vi.clearAllMocks();
});

describe("inspections — the due list", () => {
  it("shows each term's urgency and narrows the list by chip", async () => {
    renderPage();

    expect(await screen.findByText("5 days overdue")).toBeInTheDocument();
    expect(screen.getByText("in 12 days")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^Overdue/ }));

    await waitFor(() =>
      expect(termQueries.at(-1)?.get("bucket")).toBe("overdue"),
    );
  });

  it("tells two assets of one name apart on a phone", async () => {
    mockPhoneViewport();
    serveTerms([
      term("a", { item_name: "Switch", serial_number: "SN-100040" }),
      term("b", { item_name: "Switch", serial_number: "SN-100042" }),
    ]);
    renderPage();

    const cards = await screen.findAllByTestId("inspection-term-card");
    expect(cards[0]).toHaveTextContent("SN-100040 · Boiler service");
    expect(cards[1]).toHaveTextContent("SN-100042 · Boiler service");
  });

  it("names a phone's row by what it shows, then by what a tap does", async () => {
    mockPhoneViewport();
    renderPage();

    const [card] = await screen.findAllByTestId("inspection-term-card");
    const row = within(card).getByRole("button", { name: /^Boiler a/ });
    expect(row).not.toHaveAttribute("aria-label");
    expect(row).toHaveAccessibleName(/Boiler service.*Record inspection$/);
  });

  it("offers a reader neither recording nor a new plan", async () => {
    signInWith(["equipment:read", "items:read"]);
    renderPage();

    expect(await screen.findByText("Boiler a")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Record inspection/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add plan" }),
    ).not.toBeInTheDocument();
  });
});

describe("inspections — recording", () => {
  it("asks for the result before it sends anything", async () => {
    renderPage();
    const dialog = await openRecordFor("Boiler a");

    await save(dialog);

    expect(within(dialog).getByText("Choose the result")).toBeInTheDocument();
    expect(records).toHaveLength(0);
  });

  it("shows the next due date, counted from the inspection day, then saves", async () => {
    renderPage();
    const dialog = await openRecordFor("Boiler a");

    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Passed" }),
    );
    const shown = within(dialog).getByTestId("next-due").textContent;
    await save(dialog);

    await waitFor(() => expect(records).toHaveLength(1));
    const sent = records[0];
    expect(sent.getAll("entries")).toEqual(["plan-1:a"]);
    expect(sent.get("result")).toBe("PASSED");
    expect(sent.get("performed_by")).toBe("Ace Heating");
    expect(shown).toContain(
      formatDate(addMonths(String(sent.get("performed_at")), 12)),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(toast.success).toHaveBeenCalledWith("Inspection recorded");
  });

  it("says before saving that a failed asset goes out of use", async () => {
    renderPage();
    const dialog = await openRecordFor("Boiler a");

    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Failed" }),
    );

    expect(
      within(dialog).getByText("This asset will go out of use"),
    ).toBeInTheDocument();
    expect(within(dialog).queryByTestId("next-due")).not.toBeInTheDocument();
    await save(dialog);
    await waitFor(() => expect(records[0]?.get("result")).toBe("FAILED"));
  });

  it("records several rows at once, and a retry goes under the same key", async () => {
    serveRecords((attempt) =>
      attempt === 1
        ? {
            success_count: 1,
            errors: [
              {
                item_id: "b",
                plan_id: "plan-1",
                error: "The asset is retired",
                code: "equipment_retired",
              },
            ],
          }
        : { success_count: 2, errors: [] },
    );
    renderPage();
    await screen.findByText("Boiler a");

    for (const name of ["Boiler a", "Boiler b"]) {
      await userEvent.click(
        screen.getByRole("checkbox", {
          name: `Select asset ${name}, Boiler service`,
        }),
      );
    }
    await userEvent.click(
      screen.getByRole("button", { name: "Record inspection" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Covers 2 assets")).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Failed" }),
    );
    expect(
      within(dialog).getByText("2 assets will go out of use"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/^They cannot be/)).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Passed" }),
    );
    await userEvent.type(
      within(dialog).getByLabelText("Cost of the whole visit"),
      "100.01",
    );
    const share = within(dialog).getByTestId("cost-share").textContent;
    expect(share).toContain("2 entries");
    expect(share).toContain("50.00");
    expect(share).toContain("50.01");
    await save(dialog);

    const refused = await within(dialog).findByRole("alert");
    expect(refused).toHaveTextContent(
      "Boiler b · Boiler service — The asset is retired",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Try again" }),
    );

    await waitFor(() => expect(records).toHaveLength(2));
    expect(records[0].getAll("entries")).toEqual(["plan-1:a", "plan-1:b"]);
    expect(records[1].get("record_key")).toBe(records[0].get("record_key"));
    expect(records[1].get("cost")).toBe("100.01");
  });

  it.each([
    [
      "serial numbers",
      { serial_number: "SN-100040" },
      { serial_number: "SN-100042" },
      "SN-100040",
      "SN-100042",
    ],
    [
      "asset tags",
      { asset_tag: "IT-7" },
      { asset_tag: "IT-8" },
      "#IT-7",
      "#IT-8",
    ],
    [
      "places",
      { location_name: "Hall" },
      { location_name: "Kitchen" },
      "Hall",
      "Kitchen",
    ],
  ])(
    "tells two assets of one name apart by their %s",
    async (_, first, second, kept, refused) => {
      serveTerms([
        term("a", { item_name: "Switch", ...first }),
        term("b", { item_name: "Switch", ...second }),
      ]);
      serveRecords(() => ({
        success_count: 1,
        errors: [
          {
            item_id: "b",
            plan_id: "plan-1",
            error: "The asset is retired",
            code: "equipment_retired",
          },
        ],
      }));
      renderPage();

      // The list first: each row is picked by a name of its own.
      for (const which of [kept, refused]) {
        await userEvent.click(
          await screen.findByRole("checkbox", {
            name: `Select asset Switch · ${which}, Boiler service`,
          }),
        );
      }
      await userEvent.click(
        screen.getByRole("button", { name: "Record inspection" }),
      );
      const dialog = await screen.findByRole("dialog");
      await userEvent.click(
        within(dialog).getByRole("radio", { name: "Passed" }),
      );
      for (const which of [kept, refused]) {
        // Once among the covered assets, once among the next dates.
        expect(
          within(dialog).getAllByText(`Switch · ${which} · Boiler service`),
        ).toHaveLength(2);
      }
      await save(dialog);

      const alert = await within(dialog).findByRole("alert");
      expect(alert).toHaveTextContent(
        `Switch · ${refused} · Boiler service — The asset is retired`,
      );
      expect(alert).not.toHaveTextContent(kept);
      expect(toast.warning).toHaveBeenCalledWith(expect.any(String), {
        description: `Switch · ${refused} — The asset is retired`,
      });
    },
  );
});

describe("inspections — several passed at once", () => {
  const out = (id: string, over: Record<string, unknown> = {}) =>
    term(id, { status: "OUT_OF_USE", failed: true, ...over });
  const otherPlan = { plan_id: "plan-2", plan_name: "Fire" };

  /** The due list holds `listed`; asked about assets, it answers for those. */
  function serveRegister(
    listed: ReturnType<typeof term>[],
    unlisted: ReturnType<typeof term>[] = [],
  ) {
    const register = { rows: [...listed, ...unlisted] };
    server.use(
      http.get("/api/v1/equipment/inspections/terms", ({ request }) => {
        const query = new URL(request.url).searchParams;
        termQueries.push(query);
        const ids = query.getAll("item_id");
        const items = ids.length
          ? register.rows.filter((row) => ids.includes(row.item_id))
          : listed;
        return HttpResponse.json({
          ...onePage(items),
          counts: { all: items.length, overdue: 1, soon: 1, later: 0 },
        });
      }),
    );
    return register;
  }

  async function recordAllPassed() {
    renderPage();
    await userEvent.click(
      await screen.findByRole("checkbox", { name: "Select All" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Record inspection" }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Passed" }),
    );
    return dialog;
  }

  const named = async (dialog: HTMLElement) =>
    within(await within(dialog).findByTestId("returning-assets"))
      .getAllByRole("listitem")
      .map((row) => row.textContent);

  it("names the assets that come back, told apart, and not one held out by another plan", async () => {
    const twin = { item_name: "Switch" };
    serveRegister(
      [
        out("a", { ...twin, serial_number: "SN-1" }),
        term("b", { ...twin, serial_number: "SN-2" }),
        out("c", { ...twin, serial_number: "SN-3" }),
        out("d", { ...twin, serial_number: "SN-4" }),
        out("d", { ...twin, serial_number: "SN-4", ...otherPlan }),
      ],
      [out("c", { ...twin, serial_number: "SN-3", ...otherPlan })],
    );
    const dialog = await recordAllPassed();

    expect(await named(dialog)).toEqual(["Switch · SN-1", "Switch · SN-4"]);
    expect(
      within(dialog).getByText("Saving brings 2 assets back into use"),
    ).toBeInTheDocument();
    expect(termQueries.at(-1)?.getAll("item_id")).toEqual(["a", "c", "d"]);

    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Failed" }),
    );
    expect(
      within(dialog).queryByTestId("returning-assets"),
    ).not.toBeInTheDocument();
  });

  it("leaves out an asset that failed after the day of the pass", async () => {
    serveRegister([out("a"), out("b", { due_date: "2999-01-01" })]);
    const dialog = await recordAllPassed();

    expect(await named(dialog)).toEqual(["Boiler a"]);
  });

  it("drops an asset already back once part of the batch is saved", async () => {
    const register = serveRegister([out("a"), out("b")]);
    serveRecords(() => {
      register.rows = [term("a"), out("b")];
      return {
        success_count: 1,
        errors: [{ item_id: "b", plan_id: "plan-1", error: "Busy" }],
      };
    });
    const dialog = await recordAllPassed();
    expect(await named(dialog)).toEqual(["Boiler a", "Boiler b"]);

    await save(dialog);

    await waitFor(async () =>
      expect(await named(dialog)).toEqual(["Boiler b"]),
    );
  });

  it("neither asks nor says anything when every asset is in use", async () => {
    serveRegister(TERMS);
    const dialog = await recordAllPassed();

    expect(within(dialog).getByTestId("next-due")).toBeInTheDocument();
    expect(
      within(dialog).queryByTestId("returning-assets"),
    ).not.toBeInTheDocument();
    expect(termQueries.some((query) => query.has("item_id"))).toBe(false);
  });
});

describe("inspections — a new plan", () => {
  it("names what is missing, then saves a plan for a category", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.get("/api/v1/categories", () =>
        HttpResponse.json(
          onePage([
            {
              id: "cat-1",
              name: "Heating",
              code: null,
              context_tag: "equipment",
            },
          ]),
        ),
      ),
      http.post("/api/v1/equipment/inspections/plans", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "plan-2", ...body }, { status: 201 });
      }),
    );
    renderPage();
    await userEvent.click(
      await screen.findByRole("button", { name: "Add plan" }),
    );
    const dialog = await screen.findByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "Add plan" });

    await userEvent.click(submit);
    expect(
      within(dialog).getByText("Give the plan a name"),
    ).toBeInTheDocument();
    expect(body).toBeNull();

    await userEvent.type(
      within(dialog).getByLabelText(/Plan name/),
      "Smoke alarms",
    );
    await within(dialog).findByRole("option", { name: "Heating" });
    await userEvent.selectOptions(
      within(dialog).getByRole("combobox", { name: "Category" }),
      "cat-1",
    );
    await userEvent.click(submit);
    expect(
      within(dialog).getByText("Choose the first due date"),
    ).toBeInTheDocument();

    await userEvent.click(within(dialog).getByLabelText(/First due date/));
    const today = new Intl.DateTimeFormat("en", { dateStyle: "long" }).format(
      new Date(),
    );
    await userEvent.click(screen.getByRole("gridcell", { name: today }));
    await userEvent.click(submit);

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({
      name: "Smoke alarms",
      category_id: "cat-1",
      item_id: null,
      interval_months: 12,
      reminder_days: 30,
    });
  });
});
