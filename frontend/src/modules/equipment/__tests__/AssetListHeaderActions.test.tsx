import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, afterEach } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { mockPhoneViewport } from "@/test/viewport";
import { AssetListHeaderActions } from "../components/AssetListHeaderActions";
import { onePreparedAtATime } from "@/modules/shared/lib/exportProgress";

function renderActions(
  canWrite: boolean,
  canExport = true,
  registerEmpty = false,
  selecting = false,
) {
  signInWith(canExport ? ["items:read"] : []);
  const onExport = vi.fn();
  const onImport = vi.fn();
  const selection = {
    offered: true,
    active: selecting,
    onStart: vi.fn(),
    onStop: vi.fn(),
  };
  render(
    <MemoryRouter>
      <AssetListHeaderActions
        canWrite={canWrite}
        registerEmpty={registerEmpty}
        onExport={onExport}
        onImport={onImport}
        selection={selection}
      />
    </MemoryRouter>,
  );
  return { onExport, onImport, selection };
}

describe("AssetListHeaderActions", () => {
  afterEach(signOut);

  it("keeps Export and Import named for assistive technology, and Add beside them", async () => {
    const user = userEvent.setup();
    const { onExport, onImport } = renderActions(true);

    await user.click(screen.getByRole("button", { name: "Export" }));
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: /Add Asset/ })).toHaveAttribute(
      "href",
      "/equipment/add",
    );
  });

  it("offers no export of a register that holds nothing", () => {
    renderActions(true, true, true);

    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
    expect(
      screen.getByTitle("There are no assets to export yet."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import" })).toBeEnabled();
  });

  it("gives Import and Export the same header height as Add asset", () => {
    renderActions(true);

    for (const button of [
      screen.getByRole("button", { name: "Import" }),
      screen.getByRole("button", { name: "Export" }),
    ]) {
      expect(button).toHaveClass("md:h-10");
      expect(button).not.toHaveClass("md:h-8");
    }
  });

  it("orders Import before Export before Add, as the product list does", () => {
    renderActions(true);

    const buttons = screen.getAllByRole("button");
    const importAt = buttons.findIndex((b) =>
      b.textContent?.includes("Import"),
    );
    const exportAt = buttons.findIndex(
      (b) => b.getAttribute("aria-label") === "Export",
    );
    expect(importAt).toBeGreaterThan(-1);
    expect(exportAt).toBeGreaterThan(importAt);
    expect(screen.getByRole("link", { name: /Add Asset/ })).toHaveAttribute(
      "href",
      "/equipment/add",
    );
  });

  it("folds Import and Export into one menu at phone width", async () => {
    mockPhoneViewport();
    const user = userEvent.setup();
    const { onExport, onImport } = renderActions(true);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    let sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Import" }));
    expect(onImport).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Export" }));
    expect(onExport).toHaveBeenCalledTimes(1);
    // Neither has a button of its own beside the menu; Add keeps one.
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Import" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
  });

  it("starts selecting from a phone's menu, and has Cancel alone meanwhile", async () => {
    mockPhoneViewport();
    const user = userEvent.setup();
    const { selection } = renderActions(true);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Select" }));
    expect(selection.onStart).toHaveBeenCalledTimes(1);

    cleanup();
    const running = renderActions(true, true, false, true);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(running.selection.onStop).toHaveBeenCalledTimes(1);
  });

  it("offers a reader Export alone", () => {
    renderActions(false);

    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Import" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Add Asset/ }),
    ).not.toBeInTheDocument();
  });

  it("shows Export busy while the equipment export is being prepared", async () => {
    let finish!: () => void;
    renderActions(true);
    const button = screen.getByRole("button", { name: "Export" });
    let running!: Promise<void>;

    act(() => {
      running = onePreparedAtATime(
        "eq-export",
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
    });

    expect(button).toBeDisabled();
    expect(button.querySelector(".animate-spin")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Import" })).toBeEnabled();
    await act(async () => {
      finish();
      await running;
    });
    expect(button).toBeEnabled();
  });

  it("disables Export, with the reason, for an account the export would refuse", async () => {
    const user = userEvent.setup();
    const { onExport } = renderActions(false, false);

    const button = screen.getByRole("button", { name: "Export" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/cannot export the asset list/);
    await user.click(button);
    expect(onExport).not.toHaveBeenCalled();
  });
});
