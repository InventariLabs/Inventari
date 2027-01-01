import { useEffect } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@/test/utils";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { serveLocations } from "@/test/serveLocations";
import {
  pauseBeforeScan,
  scanIntoField,
  scanWithHardwareScanner,
} from "@/test/scanner";
import { rememberLastUsedLocations } from "@/modules/warehouse/lib/lastUsedLocations";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import * as modulesCtx from "@/contexts/ModulesContext";
import * as mediaQuery from "@/hooks/useMediaQuery";
import * as documentHooks from "@/modules/warehouse/hooks/useDocuments";
import { labelsApi } from "@/lib/api/labels";
import { moduleRegistry, slotComponent } from "@/lib/moduleRegistry";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import { ReadableError } from "@/lib/errors";
import IssueGoodsPage from "./IssueGoodsPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  Toaster: () => null,
}));

vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: vi.fn() }));
const rights = vi.hoisted(() => ({ write: true }));
vi.mock("@/hooks/useCanWrite", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useCanWrite")>()),
  useCanWrite: () => rights.write,
}));
vi.mock("@/hooks/useDocumentCurrency", () => ({
  useDocumentCurrency: () => "USD",
}));
vi.mock("@/hooks/useScanCamera", () => ({
  useScanCamera: () => ({
    isCameraActive: false,
    scannerError: null,
    isTorchOn: false,
    toggleTorch: vi.fn(),
    restartCamera: vi.fn(),
  }),
}));

const storagesTree = vi.hoisted(() => ({
  showModuleData: false,
  calls: [] as URLSearchParams[],
}));

vi.mock("@/modules/settings/hooks/useOrganization", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/modules/settings/hooks/useOrganization")
  >()),
  useShowModuleData: () => storagesTree.showModuleData,
}));

const profile = vi.hoisted(() => ({ valueTracking: false }));
vi.mock("@/modules/warehouse/hooks/useDocumentProfile", () => ({
  useDocumentProfile: () => ({
    data: {
      value_tracking_enabled: profile.valueTracking,
      tax_handling: "NONE",
    },
  }),
}));

vi.mock("@/modules/warehouse/hooks/useDocumentPartnerOptions", () => ({
  useDocumentPartnerOptions: () => ({
    partnerTypes: ["CUSTOMER", "BOTH"],
    selectedPartnerOffered: true,
    fieldProps: {
      partners: [{ id: "c1", name: "Acme Bistro" }],
      onPartnerSearch: vi.fn(),
      partnersLoading: false,
      partnersError: null,
      retryPartners: vi.fn(),
    },
  }),
}));

const rice = {
  item_id: "rec-1",
  product_template_id: "pt-rice",
  name: "Jasmine Rice",
  available_quantity: "12",
  location_name: "Shelf A",
  uom_id: null,
  uom_symbol: "pcs",
  is_stub: false,
};

/** The same shelf, with goods kept and priced in grams. */
const saffron = {
  ...rice,
  item_id: "rec-g",
  product_template_id: "pt-saffron",
  name: "Saffron",
  available_quantity: "1000",
  uom_id: "1",
  uom_symbol: "g",
};

/** Set by a test whose search finds nothing on the chosen shelf. */
const onlyElsewhere = vi.hoisted(() => ({ rows: [] as object[] }));

vi.mock("@/modules/warehouse/hooks/useProductSearch", () => ({
  useProductSearch: () => ({
    results: onlyElsewhere.rows.length ? [] : [rice, saffron],
    elsewhere: onlyElsewhere.rows,
    isLoading: false,
    error: null,
    search: vi.fn(),
    selectResult: vi.fn(),
    clearSearch: vi.fn(),
    query: "",
    setQuery: vi.fn(),
  }),
}));

vi.mock("@/modules/warehouse/hooks/useDocuments", () => ({
  usePostNewDocument: vi.fn(),
  useUndoDocument: () => ({ mutate: vi.fn(), isPending: false }),
}));

// A native <select> stands in for the searchable picker.
vi.mock("@/components/ui/SearchableCombobox", () => ({
  SearchableCombobox: ({
    options,
    value,
    onChange,
    label,
    error,
    id,
    createLabel,
    onCreateNew,
    searchPlaceholder,
    emptyMessage,
  }: {
    options: { id: string; name: string }[];
    value: string;
    onChange: (v: string) => void;
    label?: string;
    error?: string;
    id?: string;
    createLabel?: string;
    onCreateNew?: (query: string) => void;
    searchPlaceholder?: string;
    emptyMessage?: string;
  }) => (
    <div>
      <select
        id={id}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        data-search-placeholder={searchPlaceholder}
        data-empty-message={emptyMessage}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">—</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      {error && <p role="alert">{error}</p>}
      {onCreateNew && (
        <button type="button" onClick={() => onCreateNew("Bistro Nowe")}>
          {createLabel}
        </button>
      )}
    </div>
  ),
}));

const postMutate = vi.fn();

function renderPage() {
  const header = { data: { title: "", actions: null }, setHeader: vi.fn() };
  return render(
    <PageHeaderContext.Provider value={header}>
      <IssueGoodsPage />
    </PageHeaderContext.Provider>,
  );
}

/** What the one-step post was sent. */
function posted() {
  expect(postMutate).toHaveBeenCalledOnce();
  return postMutate.mock.calls[0][0].data;
}

async function pickRice(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    await screen.findByRole("combobox", { name: /Item/ }),
    "rice",
  );
  await user.click(await screen.findByRole("option", { name: /Jasmine Rice/ }));
}

async function pickSaffron(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    await screen.findByRole("combobox", { name: /Item/ }),
    "saffron",
  );
  await user.click(await screen.findByRole("option", { name: /Saffron/ }));
}

beforeEach(() => {
  vi.clearAllMocks();
  profile.valueTracking = false;
  window.localStorage.clear();
  onlyElsewhere.rows = [];
  storagesTree.calls = serveLocations([
    { id: "wh", name: "Main Warehouse" },
    { id: "shelf-a", name: "Shelf A", parent_id: "wh" },
  ]);
  vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(false);
  vi.spyOn(modulesCtx, "useModules").mockReturnValue({
    enabledModules: ["warehouse", "partners"],
    isModuleEnabled: () => true,
    isLoading: false,
    refreshModules: vi.fn(),
    focusModule: null,
    hiddenModules: [],
  } as unknown as ReturnType<typeof modulesCtx.useModules>);
  vi.mocked(documentHooks.usePostNewDocument).mockReturnValue({
    mutate: postMutate,
    isPending: false,
  } as unknown as ReturnType<typeof documentHooks.usePostNewDocument>);
});

describe("IssueGoodsPage", () => {
  it("adds a customer that does not exist yet without leaving the form", async () => {
    const user = userEvent.setup();
    renderPage();

    const customer = screen.getByRole("combobox", { name: "Customer" });
    expect(customer).toHaveAttribute(
      "data-search-placeholder",
      "Search customers",
    );
    expect(customer).toHaveAttribute(
      "data-empty-message",
      "No customers found — this field only lists customers you can ship to.",
    );

    await user.click(
      await screen.findByRole("button", { name: "Create new customer" }),
    );

    expect(await screen.findByDisplayValue("Bistro Nowe")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New customer" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Add customer" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Customer" })).toBeVisible();
  });

  it("issues to a customer as a delivery from the only warehouse, in one post", async () => {
    const user = userEvent.setup();
    postMutate.mockImplementation((_payload, options) =>
      options.onSuccess({
        id: "doc-1",
        number: "OUT/2026/001",
        type: "OUT",
        status: "COMPLETED",
        lines: [],
      }),
    );
    renderPage();

    expect(screen.getByText("The office gets: Delivery")).toBeInTheDocument();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Customer" }),
      "c1",
    );
    await pickRice(user);
    const quantity = screen.getByRole("spinbutton", { name: /Quantity/ });
    await user.clear(quantity);
    await user.type(quantity, "3");
    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );

    expect(posted()).toMatchObject({
      type: "OUT",
      partner_id: "c1",
      source_location_id: "wh",
      lines: [{ item_id: "rec-1", expected_quantity: 3 }],
    });
    expect(
      await screen.findByRole("heading", { name: "Issued 1 line" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "OUT/2026/001" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Undo issue" })).toBeVisible();
  });

  it("posts a gram line's price with the places it was typed", async () => {
    profile.valueTracking = true;
    postMutate.mockImplementation((_payload, options) =>
      options.onSuccess({
        id: "doc-1",
        number: "OUT/2026/001",
        type: "OUT",
        status: "COMPLETED",
        lines: [],
      }),
    );
    const user = userEvent.setup();
    renderPage();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Customer" }),
      "c1",
    );
    await pickSaffron(user);
    await user.click(
      screen.getByRole("button", { name: "Add prices for accounting" }),
    );

    const price = screen.getAllByLabelText("Unit price")[0];
    // The field asks the gram rate per kilogram once the units have arrived;
    // a typed 125,5 there is stored as the six-place gram rate.
    await waitFor(() => expect(price).toHaveValue(""));
    expect((await screen.findAllByText(/\/ kg$/)).length).toBeGreaterThan(0);
    await user.type(price, "125.5");
    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );

    expect(posted().lines[0]).toMatchObject({ unit_price: "0.1255" });
  });

  it("keeps the shelf it last issued from when the check that it is still on offer failed", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    rememberLastUsedLocations("OUT", "shelf-a", "");
    // Only the question "is this place still offered" fails; the places
    // themselves are named as before.
    server.use(
      http.get("/api/v1/locations", ({ request }) => {
        const asked = new URL(request.url).searchParams;
        return asked.has("ids") && !asked.has("usage")
          ? HttpResponse.json({ detail: "down" }, { status: 500 })
          : undefined;
      }),
    );
    postMutate.mockImplementation((_payload, options) =>
      options.onSuccess({
        id: "doc-1",
        number: "OUT/2026/001",
        type: "OUT",
        status: "COMPLETED",
        lines: [],
      }),
    );
    renderPage();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Customer" }),
      "c1",
    );
    await pickRice(user);
    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );

    // A check that could not be made is not an answer that the place is gone:
    // the shelf stays the source, and the server has the last word.
    expect(posted()).toMatchObject({ source_location_id: "shelf-a" });
  });

  it("writes off damaged goods as a scrap that names the source place and no customer", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Customer" }),
      "c1",
    );
    await pickRice(user);
    await user.click(screen.getByRole("radio", { name: /Damaged or expired/ }));

    expect(screen.getByText("The office gets: Scrap")).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Customer" }),
    ).not.toBeInTheDocument();
    // The line entered before the purpose changed is still there.
    await user.selectOptions(
      screen.getByTestId("scrap-reason-code"),
      "EXPIRED",
    );
    await user.click(screen.getByRole("button", { name: "Write off" }));

    const payload = posted();
    expect(payload).toMatchObject({
      type: "SCRAP",
      reason_code: "EXPIRED",
      source_location_id: "wh",
      lines: [{ item_id: "rec-1" }],
    });
    expect(payload.partner_id).toBeUndefined();
  });

  it("asks why before it writes goods off", async () => {
    const user = userEvent.setup();
    renderPage();

    await pickRice(user);
    await user.click(screen.getByRole("radio", { name: /Damaged or expired/ }));
    await user.click(screen.getByRole("button", { name: "Write off" }));

    expect(postMutate).not.toHaveBeenCalled();
    expect(screen.getByText("Pick a reason")).toBeInTheDocument();
  });

  it("issues for production or own use as an internal issue, with no customer asked", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("radio", { name: /For production or own use/ }),
    );
    expect(
      screen.queryByRole("combobox", { name: "Customer" }),
    ).not.toBeInTheDocument();
    await pickRice(user);
    await user.click(screen.getByRole("button", { name: "Issue for use" }));

    const payload = posted();
    expect(payload).toMatchObject({
      type: "INTERNAL_OUT",
      source_location_id: "wh",
    });
    expect(payload.partner_id).toBeUndefined();
  });

  it("offers no place another module claims, whatever the general lists mix", async () => {
    // The organization lets its general lists show module data; an issue
    // still takes goods only from places that may hold stock.
    storagesTree.showModuleData = true;
    renderPage();
    await waitFor(() => expect(storagesTree.calls.length).toBeGreaterThan(0));
    for (const asked of storagesTree.calls) {
      expect(asked.get("exclude_module_contexts")).toBe("true");
    }
    storagesTree.showModuleData = false;
  });

  it("never reads the whole tree or the whole list of locations", async () => {
    storagesTree.calls = serveLocations([
      { id: "wh", name: "Main Warehouse" },
      ...Array.from({ length: 300 }, (_, i) => ({
        id: `shelf-${i}`,
        name: `Shelf ${i}`,
        parent_id: "wh",
      })),
    ]);
    renderPage();

    await waitFor(() => expect(storagesTree.calls.length).toBeGreaterThan(1));
    for (const request of storagesTree.calls) {
      // A list request is a page of at most thirty; a tree request is one
      // level: the top, for the default source.
      if (request.has("depth")) expect(request.get("depth")).toBe("1");
      else expect(Number(request.get("limit"))).toBeLessThanOrEqual(30);
    }
  });

  it("says why nothing was posted when no goods are on the list", async () => {
    const user = userEvent.setup();
    // Two warehouses and none remembered: no source is picked for the reader.
    storagesTree.calls = serveLocations([
      { id: "wh", name: "Main Warehouse" },
      { id: "cold", name: "Cold Store" },
    ]);
    renderPage();

    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );

    expect(
      screen
        .getAllByRole("alert")
        .some((alert) => alert.textContent === "No lines added yet"),
    ).toBe(true);
    expect(postMutate).not.toHaveBeenCalled();
    // The field is the customer's, and the opening blank row is not counted
    // as a line, nor as none.
    expect(screen.getByText("Choose the customer.")).toBeInTheDocument();
    expect(
      screen.queryByText("Partner is required for this document type"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Choose the location the goods come from."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("From location is required for this document type"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/^\d+ lines?$/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("combobox", {
        name: /Item/,
        description: "Choose a product",
      }),
    ).toHaveAttribute("aria-invalid", "true");
  });

  it("counts the blank rows added to the list and says what each one lacks", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByText(/^\d+ lines?$/)).not.toBeInTheDocument();

    const addLine = await screen.findByRole("button", { name: "Add line" });
    await user.click(addLine);
    await user.click(addLine);
    expect(screen.getByText("3 lines")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );

    expect(screen.queryByText("No lines added yet")).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("combobox", { name: /Item/, description: /./ }),
    ).toHaveLength(3);
    expect(postMutate).not.toHaveBeenCalled();
  });

  it("leaves no unseen blank rows behind when the screen narrows to a phone", async () => {
    const user = userEvent.setup();
    const view = renderPage();
    const addLine = await screen.findByRole("button", { name: "Add line" });
    await user.click(addLine);
    await user.click(addLine);
    expect(screen.getByText("3 lines")).toBeInTheDocument();

    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    view.rerender(
      <PageHeaderContext.Provider
        value={{ data: { title: "", actions: null }, setHeader: vi.fn() }}
      >
        <IssueGoodsPage />
      </PageHeaderContext.Provider>,
    );

    await waitFor(() =>
      expect(screen.queryByText(/^\d+ lines?$/)).not.toBeInTheDocument(),
    );
    // Nothing to post: the phone's bar offers the two ways to add goods.
    expect(
      screen.queryByRole("button", { name: "Issue to the customer" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Enter a name" }));
    expect(
      screen.getByRole("textbox", { name: /Scan or type a name/ }),
    ).toHaveFocus();
    expect(screen.getByRole("button", { name: "Scan" })).toBeInTheDocument();
  });

  it("keeps a row with only a quantity typed in when the screen narrows to a phone", async () => {
    const user = userEvent.setup();
    const view = renderPage();
    await user.click(await screen.findByRole("button", { name: "Add line" }));
    const quantities = screen.getAllByRole("spinbutton", { name: /Quantity/ });
    await user.clear(quantities[1]);
    await user.type(quantities[1], "7");
    expect(screen.getByText("2 lines")).toBeInTheDocument();

    const rerender = () =>
      view.rerender(
        <PageHeaderContext.Provider
          value={{ data: { title: "", actions: null }, setHeader: vi.fn() }}
        >
          <IssueGoodsPage />
        </PageHeaderContext.Provider>,
      );
    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    rerender();
    expect(await screen.findByText("1 line")).toBeInTheDocument();

    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(false);
    rerender();
    expect(await screen.findByDisplayValue("7")).toBeInTheDocument();
    expect(screen.getByText("1 line")).toBeInTheDocument();
  });

  it("shows a row with only a quantity typed in on the phone, to fix or take off", async () => {
    const user = userEvent.setup();
    const view = renderPage();
    await user.click(await screen.findByRole("button", { name: "Add line" }));
    const quantities = screen.getAllByRole("spinbutton", { name: /Quantity/ });
    await user.clear(quantities[1]);
    await user.type(quantities[1], "7");

    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    view.rerender(
      <PageHeaderContext.Provider
        value={{ data: { title: "", actions: null }, setHeader: vi.fn() }}
      >
        <IssueGoodsPage />
      </PageHeaderContext.Provider>,
    );

    expect(await screen.findByText("1 line")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );
    expect(postMutate).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "1 product on the list" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(screen.queryByText(/^\d+ lines?$/)).not.toBeInTheDocument(),
    );
  });

  it("counts a blank row added after the opening one was removed", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      (await screen.findAllByRole("button", { name: "Remove" }))[0],
    );
    expect(screen.queryByText(/^\d+ lines?$/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add line" }));
    expect(screen.getByText("1 line")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );

    expect(screen.queryByText("No lines added yet")).not.toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: /Item/, description: /./ }),
    ).toBeInTheDocument();
    expect(postMutate).not.toHaveBeenCalled();
  });

  it.each([
    ["first", 0],
    ["last", -1],
  ])(
    "still counts the blank row left when the %s ones are removed",
    async (_which, at) => {
      const user = userEvent.setup();
      renderPage();

      const addLine = await screen.findByRole("button", { name: "Add line" });
      await user.click(addLine);
      await user.click(addLine);
      for (const left of ["2 lines", "1 line"]) {
        await user.click(
          screen.getAllByRole("button", { name: "Remove" }).at(at)!,
        );
        expect(screen.getByText(left)).toBeInTheDocument();
      }

      await user.click(
        screen.getByRole("button", { name: "Issue to the customer" }),
      );

      expect(screen.queryByText("No lines added yet")).not.toBeInTheDocument();
      expect(
        screen.getByRole("combobox", { name: /Item/, description: /./ }),
      ).toBeInTheDocument();
    },
  );

  it("drops the empty-list message from the footer once a line exists", async () => {
    const user = userEvent.setup();
    storagesTree.calls = serveLocations([
      { id: "wh", name: "Main Warehouse" },
      { id: "cold", name: "Cold Store" },
    ]);
    renderPage();

    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );
    expect(screen.getByText("No lines added yet")).toBeInTheDocument();

    await pickRice(user);

    expect(screen.queryByText("No lines added yet")).not.toBeInTheDocument();
    expect(screen.getByText("1 line")).toBeInTheDocument();
  });

  it("keeps the server's refusal beside the button", async () => {
    const user = userEvent.setup();
    postMutate.mockImplementation((_payload, options) =>
      options.onError({
        isAxiosError: true,
        response: {
          status: 422,
          data: { detail: { message: "Only 2 left on the shelf" } },
        },
      }),
    );
    renderPage();

    await user.click(
      screen.getByRole("radio", { name: /For production or own use/ }),
    );
    await pickRice(user);
    await user.click(screen.getByRole("button", { name: "Issue for use" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Only 2 left on the shelf",
    );
  });

  it("links a required partner tax ID refusal to the partner", async () => {
    const user = userEvent.setup();
    postMutate.mockImplementation((_payload, options) =>
      options.onError({
        isAxiosError: true,
        response: {
          status: 400,
          data: {
            detail: {
              code: "DOCUMENT_PARTNER_TAX_ID_REQUIRED",
              message: "Partner Acme Bistro has no tax ID",
            },
          },
        },
      }),
    );
    renderPage();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Customer" }),
      "c1",
    );
    await pickRice(user);
    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Partner Acme Bistro has no tax ID",
    );
    expect(
      screen.getByRole("link", { name: "Open the partner" }),
    ).toHaveAttribute("href", "/partners?edit=c1");
  });

  it("marks the line a stock refusal is about", async () => {
    const user = userEvent.setup();
    postMutate.mockImplementation((_payload, options) =>
      options.onError({
        isAxiosError: true,
        response: {
          status: 400,
          data: {
            detail: {
              code: "DOCUMENT_INSUFFICIENT_STOCK",
              message: "Jasmine Rice: 12 of 30 available",
              lines: [{ item_id: "rec-1", product_template_id: "pt-rice" }],
            },
          },
        },
      }),
    );
    renderPage();

    await user.click(
      screen.getByRole("radio", { name: /For production or own use/ }),
    );
    await pickRice(user);
    expect(screen.queryByText("Not enough in stock")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Issue for use" }));

    expect(await screen.findByText("Not enough in stock")).toBeInTheDocument();
  });

  it("drops the refusal once the refused line is taken off the list", async () => {
    const user = userEvent.setup();
    postMutate.mockImplementation((_payload, options) =>
      options.onError({
        isAxiosError: true,
        response: {
          status: 422,
          data: { detail: { message: "Only 2 left on the shelf" } },
        },
      }),
    );
    renderPage();

    await user.click(
      screen.getByRole("radio", { name: /For production or own use/ }),
    );
    await pickRice(user);
    await user.click(screen.getByRole("button", { name: "Issue for use" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    await user.click(
      screen.getAllByRole("button", { name: /Remove|Delete/ })[0],
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("retries a failed press under the same key, and a changed list under a new one", async () => {
    const user = userEvent.setup();
    postMutate.mockImplementation((_payload, options) =>
      options.onError(new Error("Network Error")),
    );
    renderPage();

    await user.click(
      screen.getByRole("radio", { name: /For production or own use/ }),
    );
    await pickRice(user);
    await user.click(screen.getByRole("button", { name: "Issue for use" }));
    await user.click(screen.getByRole("button", { name: "Issue for use" }));

    expect(postMutate).toHaveBeenCalledTimes(2);
    const [first, retry] = postMutate.mock.calls.map(([vars]) => vars.key);
    expect(first).toBeTruthy();
    expect(retry).toBe(first);

    const quantity = screen.getByRole("spinbutton", { name: /Quantity/ });
    await user.clear(quantity);
    await user.type(quantity, "2");
    await user.click(screen.getByRole("button", { name: "Issue for use" }));

    expect(postMutate.mock.calls[2][0].key).not.toBe(first);
  });

  it("shows what a picked line has in stock and says when it asks for more", async () => {
    const user = userEvent.setup();
    renderPage();

    await pickRice(user);

    expect(
      screen.getByText("In stock at Shelf A: 12 pcs."),
    ).toBeInTheDocument();
    const quantity = screen.getByLabelText(/^Quantity/);
    await user.clear(quantity);
    await user.type(quantity, "500");
    expect(
      screen.getByText("More than the 12 pcs. in stock at Shelf A"),
    ).toBeInTheDocument();
  });

  /** A product code read off a shelf that holds it in two records. */
  function scanSweetcorn() {
    const record = (id: string, quantity: number) => ({
      id,
      location: "Shelf A",
      location_id: "shelf-a",
      expiry_date: null,
      quantity,
    });
    vi.spyOn(labelsApi, "scan").mockResolvedValue({
      status: "product_stock",
      label_code: "5901234123457",
      action: "show_stock_actions",
      stock_summary: {
        total_quantity: 20,
        unit: "pcs",
        template: { id: "pt-corn", name: "Sweetcorn" },
        items: [record("corn-1", 12), record("corn-2", 8)],
      },
    });
  }

  async function chooseShelf(user: ReturnType<typeof userEvent.setup>) {
    await user.click(
      screen.getByRole("radio", { name: /For production or own use/ }),
    );
    await screen.findAllByRole("option", { name: "Shelf A" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
  }

  it.each([
    ["on a desktop", false, /Item/],
    ["on a phone", true, /Scan or type a name/],
  ])(
    "says %s that the search covers the chosen place, and opens that field",
    async (_screen, phone, searchField) => {
      onlyElsewhere.rows = [{ ...rice, location_name: "Shelf B" }];
      vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(phone);
      const user = userEvent.setup();
      renderPage();
      await chooseShelf(user);
      const opened = vi.fn();
      screen
        .getByRole("combobox", { name: "From location" })
        .addEventListener("click", opened);

      await user.type(
        await screen.findByRole(phone ? "textbox" : "combobox", {
          name: searchField,
        }),
        "rice",
      );

      expect(
        await screen.findByText("Products in Shelf A"),
      ).toBeInTheDocument();
      expect(screen.getByText("in Shelf B")).toBeInTheDocument();
      // A screen that refuses a typed name presents none as a line.
      expect(
        screen.queryByTestId("line-item-adhoc-badge-0"),
      ).not.toBeInTheDocument();
      await user.click(
        screen.getByRole("button", { name: "Change source location" }),
      );
      expect(opened).toHaveBeenCalled();
    },
  );

  it("says what the shelf holds under a line added by a typed code", async () => {
    scanSweetcorn();
    const user = userEvent.setup();
    renderPage();
    await chooseShelf(user);

    await user.click(await screen.findByRole("button", { name: "Scan" }));
    await user.type(
      screen.getByLabelText("Or type code manually"),
      "5901234123457{Enter}",
    );

    expect(
      await screen.findByText("In stock at Shelf A: 20 pcs."),
    ).toBeInTheDocument();
    const quantity = screen.getByLabelText(/^Quantity/);
    await user.clear(quantity);
    await user.type(quantity, "500");
    expect(
      screen.getByText("More than the 20 pcs. in stock at Shelf A"),
    ).toBeInTheDocument();
  });

  describe("a barcode reader at the desk", () => {
    const CORN = "5901234123457";
    const OATS = "4009876543214";
    let reads = 0;

    /**
     * A code typed into whatever has the focus, as the reader types it: each
     * a pull of the trigger of its own, never a double read of the last.
     */
    const read = (code: string) => {
      reads += 1;
      pauseBeforeScan(reads * 400);
      const target = document.activeElement;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement
      )
        scanIntoField(code, target);
      else scanWithHardwareScanner(code);
    };
    const quantities = () =>
      screen.queryAllByRole("spinbutton", { name: /^Quantity/ });

    /** Two products, each in one record on Shelf A. */
    const shelfHolds = () =>
      vi.spyOn(labelsApi, "scan").mockImplementation(async (code) => {
        const name = code === CORN ? "Sweetcorn" : "Rolled Oats";
        return {
          status: "product_stock",
          label_code: code,
          action: "show_stock_actions",
          stock_summary: {
            total_quantity: 20,
            unit: "pcs",
            template: { id: `pt-${code}`, name },
            items: [
              {
                id: `rec-${code}`,
                location: "Shelf A",
                location_id: "shelf-a",
                expiry_date: null,
                quantity: 20,
              },
            ],
          },
        };
      });

    async function openWriteOff(user: ReturnType<typeof userEvent.setup>) {
      renderPage();
      await user.click(
        screen.getByRole("radio", { name: /Damaged or expired/ }),
      );
      await screen.findAllByRole("option", { name: "Shelf A" });
      await user.selectOptions(
        screen.getByRole("combobox", { name: "From location" }),
        "shelf-a",
      );
      // The line editor is loaded on its own, and listens once it is there.
      await screen.findByRole("button", { name: "Scan" });
      // Away from the picker's stand-in, a select the page does not have.
      await user.click(document.body);
    }

    it("adds or counts a product for every code, whatever field has the focus", async () => {
      shelfHolds();
      const user = userEvent.setup();
      await openWriteOff(user);

      read(CORN);
      await screen.findByText("Sweetcorn");
      const corn = quantities()[0];

      await user.clear(corn);
      await user.type(corn, "5");
      read(OATS);
      await waitFor(() => expect(quantities()).toHaveLength(2));
      expect(corn).toHaveValue(5);

      const oats = quantities()[1];
      await user.click(oats);
      read(CORN);
      await waitFor(() => expect(corn).toHaveValue(6));
      expect(oats).toHaveValue(1);

      const note = screen.getByTestId("scrap-reason-note");
      await user.type(note, "Wet");
      read(OATS);
      await waitFor(() => expect(oats).toHaveValue(2));
      expect(note).toHaveValue("Wet");

      // A blank row's search field, where Enter would pick the first match.
      await user.click(screen.getByRole("button", { name: "Add line" }));
      await user.click(screen.getByRole("combobox", { name: /Item/ }));
      read(OATS);
      await waitFor(() => expect(oats).toHaveValue(3));
      expect(screen.getByRole("combobox", { name: /Item/ })).toHaveValue("");

      // The line's own note, a box of several rows.
      await user.click(
        screen.getAllByRole("button", { name: "More fields" })[0],
      );
      const lineNote = screen.getByRole("textbox", { name: "Notes" });
      await user.type(lineNote, "Torn");
      read(OATS);
      await waitFor(() => expect(oats).toHaveValue(4));
      expect(lineNote).toHaveValue("Torn");
    });

    it("leaves a code read while a dialog lies over the page", async () => {
      const lookup = shelfHolds();
      renderPage();
      await screen.findByRole("button", { name: "Scan" });
      const dialog = document.body.appendChild(document.createElement("div"));
      dialog.setAttribute("aria-modal", "true");

      scanWithHardwareScanner(CORN, document.body);
      dialog.remove();

      expect(lookup).not.toHaveBeenCalled();
    });
  });

  it("counts a code a barcode reader sends with the focus on the page", async () => {
    scanSweetcorn();
    const user = userEvent.setup();
    renderPage();
    await chooseShelf(user);
    await screen.findByRole("combobox", { name: /Item/ });
    (document.activeElement as HTMLElement).blur();

    scanWithHardwareScanner("5901234123457");

    expect(await screen.findByText("Sweetcorn")).toBeInTheDocument();
  });

  it("leaves a typed price in place when a code is read into its field", async () => {
    profile.valueTracking = true;
    scanSweetcorn();
    const user = userEvent.setup();
    renderPage();
    await chooseShelf(user);
    await pickRice(user);
    await user.click(
      screen.getByRole("button", { name: "Add prices for accounting" }),
    );
    const price = screen.getAllByLabelText<HTMLInputElement>("Unit price")[0];
    await user.type(price, "3");

    pauseBeforeScan();
    scanIntoField("5901234123457", price);

    expect(await screen.findByText("Sweetcorn")).toBeInTheDocument();
    // Entered again, the field writes the price with its currency's places.
    expect(price).toHaveValue("3.00");
  });

  it("on a phone says what the shelf holds of a scanned product", async () => {
    scanSweetcorn();
    const user = userEvent.setup();
    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    renderPage();
    await chooseShelf(user);

    await user.type(
      screen.getByRole("textbox", { name: /Scan or type a name/ }),
      "5901234123457{Enter}",
    );

    const card = await screen.findByRole("region", { name: "Sweetcorn" });
    expect(
      within(card).getByText("In stock at Shelf A: 20 pcs."),
    ).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Add" }));
    expect(
      screen.getByText("In stock at Shelf A: 20 pcs."),
    ).toBeInTheDocument();
  });

  it("on a phone takes the goods one by one, counted with big buttons", async () => {
    const user = userEvent.setup();
    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    renderPage();

    await user.click(
      screen.getByRole("radio", { name: /For production or own use/ }),
    );
    await user.type(
      screen.getByRole("textbox", { name: /Scan or type a name/ }),
      "rice",
    );
    await user.click(
      screen.getByRole("button", { name: /Jasmine Rice.*In Shelf A: 12 pcs/ }),
    );
    const card = screen.getByRole("region", { name: "Jasmine Rice" });
    expect(within(card).getByText("In Shelf A: 12 pcs.")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Increase" }));
    await user.click(within(card).getByRole("button", { name: "Increase" }));
    await user.click(within(card).getByRole("button", { name: "Add" }));

    expect(screen.getByText("1 product on the list")).toBeInTheDocument();
    expect(screen.getByText("Quantity: 3")).toBeInTheDocument();
    expect(
      screen.getByText("In stock at Shelf A: 12 pcs."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Issue for use" }));

    expect(posted()).toMatchObject({
      type: "INTERNAL_OUT",
      lines: [{ item_id: "rec-1", expected_quantity: 3 }],
    });
  });

  it("on a phone asks for no quantity while a fraction is typed after a refused issue", async () => {
    const user = userEvent.setup();
    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    renderPage();

    await user.click(
      screen.getByRole("radio", { name: /For production or own use/ }),
    );
    await user.type(
      screen.getByRole("textbox", { name: /Scan or type a name/ }),
      "rice",
    );
    await user.click(
      screen.getByRole("button", { name: /Jasmine Rice.*In Shelf A: 12 pcs/ }),
    );
    await user.click(
      within(screen.getByRole("region", { name: "Jasmine Rice" })).getByRole(
        "button",
        { name: "Add" },
      ),
    );
    const field = screen.getByRole("spinbutton", { name: /Jasmine Rice/ });
    await user.clear(field);
    await user.click(screen.getByRole("button", { name: "Issue for use" }));
    expect(postMutate).not.toHaveBeenCalled();
    expect(field).toHaveAttribute("aria-invalid", "true");

    await user.click(field);
    fireEvent.change(field, { target: { value: "1" } });
    // A browser reports the half-typed "1." of a number field as empty.
    fireEvent.change(field, { target: { value: "" } });

    expect(field).not.toHaveAttribute("aria-invalid", "true");
    expect(
      screen.queryByText("Quantity must be greater than 0"),
    ).not.toBeInTheDocument();
  });
});

describe("fields another module adds to the issue screen", () => {
  const beforeSubmit = vi.fn();

  function CarrierPanel({
    data,
  }: {
    data: SlotDataMap["document_form_extra"];
  }) {
    return (
      <>
        <p>
          Carrier panel: {data.action} {data.documentType}, {data.lines.length}{" "}
          lines
        </p>
        <button
          type="button"
          onClick={() => data.setMetaData("slot_probe", { carrier: "DHL" })}
        >
          Carrier DHL
        </button>
      </>
    );
  }

  function GradeField({
    data,
  }: {
    data: SlotDataMap["document_line_form_extra"];
  }) {
    const { registerBeforeSubmit, line } = data;
    useEffect(
      () => registerBeforeSubmit(() => beforeSubmit(line.name)),
      [registerBeforeSubmit, line.name],
    );
    return (
      <>
        <p>Grade of {line.name}</p>
        <button
          type="button"
          onClick={() => data.setMetaData("slot_probe", { grade: "A" })}
        >
          Grade {line.name} A
        </button>
        {line.metaData.slot_probe && <p>{line.name} graded</p>}
      </>
    );
  }

  beforeEach(() => {
    beforeSubmit.mockReset();
    moduleRegistry.register({
      name: "slot-probe",
      routes: [],
      slots: [
        {
          slot: "document_form_extra",
          component: slotComponent(CarrierPanel),
        },
        {
          slot: "document_line_form_extra",
          component: slotComponent(GradeField),
        },
      ],
    });
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["warehouse", "partners", "slot-probe"],
      isModuleEnabled: () => true,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    } as unknown as ReturnType<typeof modulesCtx.useModules>);
  });

  it("shows the panel, follows the purpose, and puts a field under every line", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(
      screen.getByText("Carrier panel: issue OUT, 0 lines"),
    ).toBeInTheDocument();

    await pickRice(user);
    expect(screen.getByText("Grade of Jasmine Rice")).toBeInTheDocument();
    expect(
      screen.getByText("Carrier panel: issue OUT, 1 lines"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /Damaged or expired/ }));
    expect(
      screen.getByText("Carrier panel: issue SCRAP, 1 lines"),
    ).toBeInTheDocument();
  });

  it("sends what the module put on the document and on the line", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Customer" }),
      "c1",
    );
    await pickRice(user);

    await user.click(
      screen.getByRole("button", { name: "Grade Jasmine Rice A" }),
    );
    await user.click(screen.getByRole("button", { name: "Carrier DHL" }));
    expect(screen.getByText("Jasmine Rice graded")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );

    expect(posted()).toMatchObject({
      meta_data: { slot_probe: { carrier: "DHL" } },
      lines: [{ meta_data: { slot_probe: { grade: "A" } } }],
    });
  });

  it("shows the line field in the phone's list as well", async () => {
    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    const user = userEvent.setup();
    renderPage();
    await user.type(
      screen.getByRole("textbox", { name: /Scan or type a name/ }),
      "rice",
    );
    await user.click(
      screen.getByRole("button", { name: /Jasmine Rice.*In Shelf A: 12 pcs/ }),
    );
    await user.click(
      within(screen.getByRole("region", { name: "Jasmine Rice" })).getByRole(
        "button",
        { name: "Add" },
      ),
    );

    expect(
      await screen.findByText("Grade of Jasmine Rice"),
    ).toBeInTheDocument();
  });

  it("lets the module save before the press is sent, and stops it when the module refuses", async () => {
    const user = userEvent.setup();
    postMutate.mockImplementation((_payload, options) =>
      options.onSuccess({
        id: "doc-1",
        number: "OUT/2026/001",
        type: "OUT",
        status: "COMPLETED",
        lines: [],
      }),
    );
    renderPage();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Customer" }),
      "c1",
    );
    await pickRice(user);

    beforeSubmit.mockRejectedValueOnce(
      new ReadableError("Grade the rice first"),
    );
    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );
    expect(await screen.findByText("Grade the rice first")).toBeInTheDocument();
    expect(postMutate).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "Issue to the customer" }),
    );
    await screen.findByRole("heading", { name: "Issued 1 line" });
    expect(beforeSubmit).toHaveBeenCalledTimes(2);
    expect(beforeSubmit.mock.invocationCallOrder[1]).toBeLessThan(
      postMutate.mock.invocationCallOrder[0],
    );
  });

  it("takes one press at a time while a module is still saving its fields", async () => {
    const user = userEvent.setup();
    postMutate.mockImplementation((_payload, options) =>
      options.onSuccess({
        id: "doc-1",
        number: "OUT/2026/001",
        type: "OUT",
        status: "COMPLETED",
        lines: [],
      }),
    );
    renderPage();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Customer" }),
      "c1",
    );
    await pickRice(user);

    let finishSaving: () => void = () => {};
    beforeSubmit.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishSaving = resolve;
      }),
    );
    const issue = screen.getByRole("button", { name: "Issue to the customer" });
    await user.click(issue);

    // The press is still waiting for the module: a second one, or a changed
    // list, must not start a second document.
    expect(issue).toBeDisabled();
    await user.click(issue);
    expect(beforeSubmit).toHaveBeenCalledTimes(1);

    finishSaving();
    await screen.findByRole("heading", { name: "Issued 1 line" });
    expect(postMutate).toHaveBeenCalledTimes(1);
  });
});

describe("IssueGoodsPage — an account that cannot post", () => {
  afterEach(() => {
    rights.write = true;
    signOut();
  });

  it("is told the account cannot do this, and where it can look", () => {
    rights.write = false;
    signInWith(["warehouse:read"]);
    renderPage();

    expect(screen.getByRole("note")).toHaveTextContent(
      "Your account cannot do this",
    );
    expect(screen.getByRole("link", { name: "History" })).toHaveAttribute(
      "href",
      "/warehouse/history",
    );
  });
});
