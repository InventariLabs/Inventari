import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { server } from "@/test/mocks/server";
import SettingsDataTab from "./SettingsDataTab";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

// One knob, flipped per test: the tab reads `items:write` to decide whether
// the bulk import tile exists at all.
const rights = vi.hoisted(() => ({
  itemsWrite: true,
  itemsRead: true,
  admin: false,
}));
vi.mock("@/hooks/useHasPermission", () => ({
  useHasPermission: (permission: string) =>
    permission === "admin:access" ? rights.admin : rights.itemsRead,
}));
// The administrator's row asks the server for itself; its own test covers it.
vi.mock("@/modules/settings/components/DataCopyRow", () => ({
  default: () => <div>copy of all data</div>,
}));
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: (moduleName: string) =>
    moduleName === "items" ? rights.itemsWrite : true,
}));

function renderTab() {
  return render(
    <MemoryRouter initialEntries={["/settings"]}>
      <Routes>
        <Route path="/settings" element={<SettingsDataTab />} />
        <Route path="/inventory/items" element={<div>products list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("SettingsDataTab", () => {
  afterEach(() => {
    rights.itemsWrite = true;
    rights.itemsRead = true;
    rights.admin = false;
  });

  it("offers the copy of all data to an administrator only", () => {
    renderTab();
    expect(screen.queryByText("copy of all data")).not.toBeInTheDocument();

    rights.admin = true;
    renderTab();
    expect(screen.getByText("copy of all data")).toBeInTheDocument();
  });

  it("hides the import tile from a role that cannot add products", () => {
    // The backend refuses a read-only account on /items/import — the tile
    // must not walk it to a wizard that refuses every row.
    rights.itemsWrite = false;
    renderTab();

    expect(screen.queryByText("Import")).not.toBeInTheDocument();
    // The export is a read — it stays.
    expect(screen.getByText("Export")).toBeInTheDocument();
  });

  it("is absent for a role that may neither read nor add products", () => {
    rights.itemsWrite = false;
    rights.itemsRead = false;
    const { container } = renderTab();

    expect(container).toBeEmptyDOMElement();
  });

  it("offers the import tile to a role that may write products", () => {
    renderTab();

    expect(screen.getByText("Import")).toBeInTheDocument();
  });
  it("leads to the import wizard instead of promising it later", () => {
    // The card answered "Import will be available soon!" while the wizard —
    // XLSX / CSV / Grocy — sat two clicks away on the products list.
    renderTab();

    fireEvent.click(screen.getByText("Import"));

    expect(screen.getByText("products list")).toBeInTheDocument();
  });

  it("says why the server refused the export", async () => {
    const message = "You may not read products.";
    server.use(
      http.get("*/api/v1/items/export/xlsx", () =>
        HttpResponse.json(
          { detail: { code: "FORBIDDEN", message } },
          { status: 403 },
        ),
      ),
    );
    renderTab();

    fireEvent.click(screen.getByText("Export"));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(message, { id: "export" }),
    );
  });

  it("cannot start a second export while one is being prepared", async () => {
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.get("*/api/v1/items/export/xlsx", async () => {
        await answered;
        return HttpResponse.json(
          { detail: { code: "FORBIDDEN", message: "No." } },
          { status: 403 },
        );
      }),
    );
    renderTab();
    const button = screen.getByRole("button", { name: /Export/ });

    fireEvent.click(button);

    expect(button).toBeDisabled();
    expect(button.querySelector(".animate-spin")).not.toBeNull();
    answer();
    await waitFor(() => expect(button).toBeEnabled());
    expect(button.querySelector(".animate-spin")).toBeNull();
  });

  it("has no button that only looks disabled", () => {
    // `opacity-50 cursor-not-allowed` without `disabled`: greyed out to the
    // eye, focusable and clickable to everything else, including a screen
    // reader.
    renderTab();

    for (const button of screen.getAllByRole("button")) {
      // Unprefixed classes only: `disabled:opacity-50` in the Button base is
      // the honest kind — it applies when the button really is disabled.
      const classes = button.className.split(/\s+/);
      const looksDisabled =
        classes.includes("opacity-50") ||
        classes.includes("cursor-not-allowed");
      if (looksDisabled) {
        expect(button).toBeDisabled();
      }
    }
  });
});
