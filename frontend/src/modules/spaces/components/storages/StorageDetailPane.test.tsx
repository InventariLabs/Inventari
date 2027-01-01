import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { renderRouted, screen, waitFor, within } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { makeStorageSummary } from "@/test/factories/storage";
import type { StorageLocation } from "@/types";
import { StorageDetailPane } from "./StorageDetailPane";
import { mockPhoneViewport } from "@/test/viewport";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/utils/helpers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/helpers")>()),
  downloadBlob: vi.fn(),
}));

const { enabledModulesMock } = vi.hoisted(() => ({
  enabledModulesMock: vi.fn<() => string[]>(() => []),
}));
vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useEnabledModulesOptional: () => enabledModulesMock(),
}));

const node = makeStorageSummary({
  id: "shelf-a",
  name: "Shelf A",
  parent_id: "rack-1",
  short_code: "SH-A",
});
const storage = {
  ...node,
  description: null,
  location_details: null,
} as unknown as StorageLocation;
const path = [
  { id: "rack-1", name: "Rack 1" },
  { id: "shelf-a", name: "Shelf A" },
] as never;

beforeEach(() => {
  signInWith(["locations:read", "locations:write", "items:read"]);
  server.use(
    http.get("/api/v1/locations", () =>
      HttpResponse.json({ items: [], total: 0, limit: 50, offset: 0 }),
    ),
  );
});

afterEach(() => {
  signOut();
  enabledModulesMock.mockReturnValue([]);
});

function renderPane(
  shown: StorageLocation = storage,
  { canWriteItems = true } = {},
) {
  const props = {
    node,
    storage: shown,
    path,
    excludeModuleContexts: false,
    canWriteStorage: true,
    canWriteItems,
    onSelect: vi.fn(),
    onMove: vi.fn(),
    onAddInside: vi.fn(),
    onDeleted: vi.fn(),
    onLeave: (go: () => void) => go(),
  };
  const { search } = renderRouted(<StorageDetailPane {...props} />);
  return { ...props, search };
}

/**
 * The inline rename is the one write the pane makes itself. A rename that
 * sends an unchanged name, keeps the field open after a refusal with the
 * refused name in it, or ignores Escape fails one of these.
 */
describe("StorageDetailPane — renaming in place", () => {
  it("saves a new name on Enter and closes the field", async () => {
    let body: Record<string, unknown> = {};
    server.use(
      http.put("/api/v1/locations/shelf-a", async ({ request }) => {
        body = (await request.json()) as typeof body;
        return HttpResponse.json({ ...storage, ...body });
      }),
    );
    const user = userEvent.setup();
    renderPane();

    await user.click(screen.getByRole("button", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Location name" });
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, "Shelf A1{Enter}");

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Location updated successfully!",
      ),
    );
    expect(body).toEqual({ name: "Shelf A1" });
    expect(
      screen.queryByRole("textbox", { name: "Location name" }),
    ).not.toBeInTheDocument();
  });

  it("sends nothing for an unchanged name", async () => {
    const saved = vi.fn();
    server.use(
      http.put("/api/v1/locations/shelf-a", () => {
        saved();
        return HttpResponse.json(storage);
      }),
    );
    const user = userEvent.setup();
    renderPane();

    await user.click(screen.getByRole("button", { name: "Rename" }));
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(
      screen.queryByRole("textbox", { name: "Location name" }),
    ).not.toBeInTheDocument();
    expect(saved).not.toHaveBeenCalled();
  });

  it("puts the old name back and says why when the rename is refused", async () => {
    server.use(
      http.put("/api/v1/locations/shelf-a", () =>
        HttpResponse.json(
          { detail: "Name already used here" },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderPane();

    await user.click(screen.getByRole("button", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Location name" });
    await user.clear(field);
    await user.type(field, "Rack 1{Enter}");

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Name already used here"),
    );
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByRole("textbox", { name: "Location name" })).toHaveValue(
      "Shelf A",
    );
  });

  it("drops the typed name on Escape and on Cancel", async () => {
    const user = userEvent.setup();
    renderPane();

    await user.click(screen.getByRole("button", { name: "Rename" }));
    await user.type(
      screen.getByRole("textbox", { name: "Location name" }),
      " draft{Escape}",
    );
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByRole("textbox", { name: "Location name" })).toHaveValue(
      "Shelf A",
    );

    await user.type(
      screen.getByRole("textbox", { name: "Location name" }),
      " draft",
    );
    await user.click(screen.getByRole("button", { name: "Cancel rename" }));
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByRole("textbox", { name: "Location name" })).toHaveValue(
      "Shelf A",
    );
  });
});

describe("StorageDetailPane — a virtual location", () => {
  it("names its role the way its own name does", () => {
    renderPane({
      ...storage,
      name: "Consumed (Virtual)",
      usage: "customer",
    } as StorageLocation);

    // The badge beside "Consumed (Virtual)" never reads "Customer".
    expect(screen.queryByText("Customer")).not.toBeInTheDocument();
    expect(screen.getAllByText("Out of stock").length).toBeGreaterThan(0);
  });
});

describe("StorageDetailPane — the header's actions", () => {
  it("downloads the location's label under its code", async () => {
    server.use(
      http.get(
        "/api/v1/locations/shelf-a/print",
        () =>
          new HttpResponse(new Blob(["png"]), {
            headers: { "Content-Type": "image/png" },
          }),
      ),
    );
    const { downloadBlob } = await import("@/utils/helpers");
    const user = userEvent.setup();
    renderPane();

    await user.click(screen.getByRole("button", { name: "Download label" }));
    await waitFor(() =>
      expect(downloadBlob).toHaveBeenCalledWith(
        expect.anything(),
        "storage_SH-A.png",
      ),
    );
  });

  it("names the label button in words at every width", () => {
    renderPane();

    const button = screen.getByRole("button", { name: "Download label" });
    expect(button).toHaveTextContent("Download label");
    expect(button.querySelector(".hidden")).toBeNull();
  });

  it("puts every action behind the three dots on a phone", async () => {
    mockPhoneViewport();
    const user = userEvent.setup();
    const props = renderPane();

    expect(
      screen.queryByRole("button", { name: "Add location inside" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((entry) => entry.textContent),
    ).toEqual([
      "Add location inside",
      "Add product here",
      "Download label",
      "Move to…",
    ]);

    await user.click(within(dialog).getByRole("button", { name: "Move to…" }));
    expect(props.onMove).toHaveBeenCalledWith(["shelf-a"]);
  });

  it("lists each printer behind the three dots on a phone", async () => {
    enabledModulesMock.mockReturnValue(["printing"]);
    mockPhoneViewport();
    const user = userEvent.setup();
    server.use(
      http.get("/api/v1/printing/agents", () =>
        HttpResponse.json({
          items: [
            { id: "p-1", name: "Counter", online: true },
            { id: "p-2", name: "Cold store", online: false },
          ],
          total: 2,
          limit: 50,
          offset: 0,
        }),
      ),
    );
    renderPane();

    await user.click(screen.getByRole("button", { name: "More actions" }));
    for (const printer of ["Counter", "Cold store"]) {
      expect(
        await screen.findByRole("button", {
          name: `Send to printer · ${printer}`,
        }),
      ).toBeEnabled();
    }
    expect(screen.getByText("offline")).toBeInTheDocument();
  });

  it("offers no printer on a phone when their list could not be read", async () => {
    enabledModulesMock.mockReturnValue(["printing"]);
    mockPhoneViewport();
    const user = userEvent.setup();
    const asked = vi.fn();
    server.use(
      http.get("/api/v1/printing/agents", () => {
        asked();
        return HttpResponse.json({ detail: "down" }, { status: 503 });
      }),
    );
    renderPane();
    await waitFor(() => expect(asked).toHaveBeenCalled());

    await user.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      screen.getByRole("button", { name: "Download label" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Send to printer/ }),
    ).not.toBeInTheDocument();
  });

  it("opens the new product form on this location from the menu", async () => {
    mockPhoneViewport();
    const user = userEvent.setup();
    const { search } = renderPane();

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Add product here",
      }),
    );
    expect(search()).toBe("location_id=shelf-a");
  });

  it("holds a new name to the length the server accepts", async () => {
    const user = userEvent.setup();
    renderPane();

    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(
      screen.getByRole("textbox", { name: "Location name" }),
    ).toHaveAttribute("maxlength", "100");
  });

  it("says when the label could not be downloaded", async () => {
    server.use(
      http.get("/api/v1/locations/shelf-a/print", () =>
        HttpResponse.json({}, { status: 500 }),
      ),
    );
    const user = userEvent.setup();
    renderPane();

    await user.click(screen.getByRole("button", { name: "Download label" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Error downloading labels"),
    );
  });

  it("moves this location, and leads back up to its parent", async () => {
    const user = userEvent.setup();
    const props = renderPane();

    await user.click(screen.getByRole("button", { name: "Move to…" }));
    expect(props.onMove).toHaveBeenCalledWith(["shelf-a"]);

    // The path's crumb is the one way back up: a back button above it named
    // the same parent a second time.
    const crumbs = screen.getAllByRole("button", { name: "Rack 1" });
    expect(crumbs).toHaveLength(1);
    await user.click(crumbs[0]);
    expect(props.onSelect).toHaveBeenCalledWith("rack-1");
  });

  it("puts no dash under the name where no type is set", () => {
    renderPane();

    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });
});

/**
 * The Moves tab shows the movement ledger, so it is offered only where a
 * module that reads the ledger is on; anywhere else it would open blank.
 */
describe("StorageDetailPane — the Moves tab", () => {
  it("is not offered where no module reads the ledger", () => {
    enabledModulesMock.mockReturnValue(["core", "items", "locations"]);
    renderPane();

    expect(screen.getByRole("tab", { name: "Contents" })).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "Moves" }),
    ).not.toBeInTheDocument();
  });

  it("is offered where one does", () => {
    enabledModulesMock.mockReturnValue(["items", "stock_takes"]);
    renderPane();

    expect(screen.getByRole("tab", { name: "Moves" })).toBeInTheDocument();
  });
});

describe("StorageDetailPane — an empty location", () => {
  const inEmptyState = async () =>
    within(await screen.findByTestId("empty-state")).queryByRole("button", {
      name: "Add product here",
    });

  it("offers adding a product where it says it is empty", async () => {
    const user = userEvent.setup();
    const { search } = renderPane();

    await user.click((await inEmptyState())!);

    expect(search()).toBe("location_id=shelf-a");
  });

  it.each([
    ["the reader cannot add products", {}, { canWriteItems: false }],
    ["the location is virtual", { usage: "customer" }, {}],
    ["the location is archived", { settings: { archived: true } }, {}],
  ])("offers none when %s", async (_case, change, rights) => {
    renderPane({ ...storage, ...change } as StorageLocation, rights);

    expect(await inEmptyState()).toBeNull();
  });
});
