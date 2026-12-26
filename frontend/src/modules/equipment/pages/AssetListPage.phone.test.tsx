import { useState, type ReactNode } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { renderRouted } from "@/test/utils";
import { mockPhoneViewport } from "@/test/viewport";
import AssetListPage from "./AssetListPage";

vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useModules: () => ({
    enabledModules: ["equipment"],
    isModuleEnabled: () => true,
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

function HeaderHost({ children }: { children: ReactNode }) {
  const [data, setData] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      <div>{data.actions}</div>
      {children}
    </PageHeaderContext.Provider>
  );
}

const asked: URLSearchParams[] = [];

beforeEach(() => {
  asked.length = 0;
  signInWith(["equipment:read", "equipment:write", "items:read"]);
  server.use(
    http.get("/api/v1/categories", () => HttpResponse.json(onePage([]))),
    http.get("/api/v1/locations", () => HttpResponse.json(onePage([]))),
    http.get("/api/v1/items/archived", () =>
      HttpResponse.json({
        items: [
          {
            id: "old-1",
            name: "Old printer",
            deletion_reason: "SOLD",
            deletion_notes: "Collected by the buyer",
            deleted_at: "2026-01-02T10:00:00Z",
          },
        ],
        total: 1,
        offset: 0,
        limit: 50,
      }),
    ),
    http.get("/api/v1/equipment/assets", ({ request }) => {
      asked.push(new URL(request.url).searchParams);
      return HttpResponse.json({
        items: [1, 2].map((n) => ({
          id: `asset-${n}`,
          name: `Laptop ${n}`,
          quantity: 1,
          metadata: { equipment: { equipment_status: "AVAILABLE" } },
        })),
        total: 2,
        offset: 0,
        limit: 50,
      });
    }),
  );
});
afterEach(signOut);

const renderPhone = () => {
  mockPhoneViewport();
  return renderRouted(
    <HeaderHost>
      <AssetListPage />
    </HeaderHost>,
    { address: "/equipment/assets" },
  );
};

describe("The asset list on a phone", () => {
  it("gives the rows checkboxes while selecting, and takes them back", async () => {
    const user = userEvent.setup();
    renderPhone();
    expect(await screen.findAllByTestId("asset-card")).toHaveLength(2);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    const startSelecting = async () => {
      await user.click(screen.getByRole("button", { name: "More actions" }));
      const menu = await screen.findByRole("dialog");
      await user.click(within(menu).getByRole("button", { name: "Select" }));
    };
    await startSelecting();
    expect(await screen.findAllByRole("checkbox")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    // The last tick taken off ends it as Cancel does.
    await startSelecting();
    const first = (await screen.findAllByRole("checkbox"))[0];
    await user.click(first);
    expect(first).toBeChecked();
    await user.click(first);
    await waitFor(() =>
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument(),
    );
  });

  it("orders the list and leaves out retired assets from the one sheet", async () => {
    const user = userEvent.setup();
    renderPhone();
    await screen.findAllByTestId("asset-card");
    expect(screen.getByText("Newest first")).toBeInTheDocument();

    await user.click(screen.getByTestId("list-filters"));
    const sheet = await screen.findByRole("dialog");
    await user.selectOptions(
      within(sheet).getByRole("combobox", { name: "Order" }),
      "name:asc",
    );
    await user.click(
      within(sheet).getByRole("switch", { name: "Hide retired assets" }),
    );
    await waitFor(() => {
      const last = asked[asked.length - 1];
      expect(last?.get("sort")).toBe("name");
      expect(last?.get("hide_retired")).toBe("true");
    });
    expect(within(screen.getByTestId("list-filters")).getByText("1")).toBe(
      screen.getByTestId("list-filters").lastElementChild,
    );

    await user.click(within(sheet).getByRole("button", { name: "Clear" }));
    await waitFor(() =>
      expect(asked[asked.length - 1]?.get("hide_retired")).not.toBe("true"),
    );
  });

  it("lists the archive with the reason, the note and Restore", async () => {
    const user = userEvent.setup();
    renderPhone();
    await screen.findAllByTestId("asset-card");
    await user.click(screen.getByTestId("list-filters"));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByText(/^Archive/));
    await user.click(within(sheet).getByRole("button", { name: "Show" }));

    expect(await screen.findByText("Old printer")).toBeInTheDocument();
    expect(screen.getByText("1 archived asset")).toBeInTheDocument();
    expect(screen.getByText(/Collected by the buyer/)).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Restore Old printer" }),
    );
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Old printer",
    );
  });
});
