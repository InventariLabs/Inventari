import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import AssetListPage from "../pages/AssetListPage";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { ModulesProvider } from "@/contexts/ModulesContext";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/hooks/useModulePageHeader", () => ({
  useModulePageHeader: () => ({ setHeader: vi.fn() }),
}));

const emptyPage = {
  items: [],
  total: 0,
  offset: 0,
  limit: 50,
  has_more: false,
};

/** A register that holds something: an empty one shows no chips at all. */
const oneAsset = {
  ...emptyPage,
  items: [
    {
      id: "a-1",
      name: "Drill",
      context_tag: "equipment",
      status: "ACTIVE",
      metadata: { equipment: { equipment_status: "AVAILABLE" } },
    },
  ],
  total: 1,
};

function Address() {
  const { search } = useLocation();
  return <output data-testid="address">{search}</output>;
}

function renderList(entry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter initialEntries={[entry]}>
          <AssetListPage />
          <Address />
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
}

const chip = (key: string) => screen.getByTestId(`filter-${key}`);
const isLit = (el: HTMLElement) => el.className.includes("ring-primary-500");

describe("AssetListPage — what the address says is what the controls show", () => {
  it("lights the Checked Out chip, not All, for ?checked_out=1", async () => {
    server.use(
      http.get("/api/v1/equipment/assets", () => HttpResponse.json(emptyPage)),
    );
    renderList("/equipment/assets?checked_out=1");

    await screen.findByText("No assets are checked out");
    expect(isLit(chip("DEPLOYED"))).toBe(true);
    expect(isLit(chip("all"))).toBe(false);
  });

  it("'All' drops the checked-out flag from the address", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/v1/equipment/assets", ({ request }) =>
        HttpResponse.json(
          request.url.includes("checked_out") ? emptyPage : oneAsset,
        ),
      ),
    );
    renderList("/equipment/assets?checked_out=1");

    await screen.findByText("No assets are checked out");
    await user.click(chip("all"));
    await waitFor(() =>
      expect(screen.getByTestId("address")).toHaveTextContent(/^$/),
    );
    expect(isLit(chip("all"))).toBe(true);
  });

  it("keeps the search phrase in the address and reads it back from there", async () => {
    let requested = "";
    server.use(
      http.get("/api/v1/equipment/assets", ({ request }) => {
        requested = new URL(request.url).search;
        return HttpResponse.json(emptyPage);
      }),
    );
    renderList("/equipment/assets?q=QA");

    expect(screen.getByTestId("list-search-input")).toHaveValue("QA");
    await waitFor(() => expect(requested).toContain("search=QA"));

    fireEvent.change(screen.getByTestId("list-search-input"), {
      target: { value: "Dell" },
    });
    await waitFor(() =>
      expect(screen.getByTestId("address")).toHaveTextContent("q=Dell"),
    );
  });
});

describe("AssetListPage — the filters name what the register holds", () => {
  it("lists the retired assets by chip, and lights it from the address", async () => {
    const user = userEvent.setup();
    let requested = "";
    server.use(
      http.get("/api/v1/equipment/assets", ({ request }) => {
        requested = new URL(request.url).search;
        return HttpResponse.json(oneAsset);
      }),
    );
    const { unmount } = renderList("/equipment/assets");
    expect(await screen.findByTestId("filter-RETIRED")).toHaveTextContent(
      "Retired",
    );
    await user.click(chip("RETIRED"));
    await waitFor(() => expect(requested).toContain("status=RETIRED"));
    expect(screen.getByTestId("address")).toHaveTextContent("status=RETIRED");
    unmount();

    renderList("/equipment/assets?status=RETIRED");
    expect(isLit(chip("RETIRED"))).toBe(true);
    expect(isLit(chip("all"))).toBe(false);
  });

  it("offers equipment's categories, not the ones no asset can be filed under", async () => {
    server.use(
      http.get("/api/v1/equipment/assets", () => HttpResponse.json(emptyPage)),
      http.get("/api/v1/categories", () =>
        HttpResponse.json(
          onePage([
            { id: "c-1", name: "Drones", code: null, context_tag: "equipment" },
            { id: "c-2", name: "Oddments", code: null, context_tag: null },
            { id: "c-3", name: "Dairy", code: null, context_tag: "food" },
          ]),
        ),
      ),
    );
    renderList("/equipment/assets?category=c-1");

    expect(
      await screen.findByRole("option", { name: "Drones" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Oddments" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Dairy" }),
    ).not.toBeInTheDocument();
  });
});

describe("AssetListPage — a search that matches nothing", () => {
  it("says nothing matches, not that the register is empty, and clears the phrase", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/v1/equipment/assets", () => HttpResponse.json(emptyPage)),
    );
    renderList("/equipment/assets?q=zzzzqq");

    expect(
      await screen.findByRole("heading", {
        name: "No assets match your search",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No assets yet")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() =>
      expect(screen.getByTestId("address")).toHaveTextContent(/^$/),
    );
    expect(screen.getByTestId("list-search-input")).toHaveValue("");
  });
});
