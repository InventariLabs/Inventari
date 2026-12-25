import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import { mockPhoneViewport, mockResizableViewport } from "@/test/viewport";
import { AssetDetailHeaderActions } from "@/modules/equipment/components/AssetDetailHeaderActions";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const noop = vi.fn();

function renderActions(overrides: Record<string, unknown> = {}) {
  render(
    <MemoryRouter>
      <AssetDetailHeaderActions
        itemId="item-1"
        status="AVAILABLE"
        isArchived={false}
        activeAssignment={null}
        approvalStatus={undefined}
        onRequestApproval={noop}
        onChangeStatus={noop}
        bulkEditPending={false}
        onCheckout={noop}
        onCheckin={noop}
        onRestore={noop}
        onPurge={noop}
        canPurge
        onRetire={noop}
        onArchive={noop}
        {...overrides}
      />
    </MemoryRouter>,
  );
}

/**
 * The edit link was a ghost icon button with neither a label nor a tooltip:
 * a screen reader announced "button" and stopped, beside a control that
 * takes the asset off the active list.
 */
describe("icon controls on the asset detail header", () => {
  it("names every one of them", () => {
    renderActions();

    expect(
      screen.getByRole("link", { name: "Edit asset" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retire" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archive" })).toBeInTheDocument();
  });

  it("says why retiring is unavailable, on the screen and in the name", () => {
    renderActions({
      status: "DEPLOYED",
      activeAssignment: {
        id: "a-1",
        item_id: "item-1",
        assigned_to_name: "Anna Kowalska",
        checked_in_at: null,
      },
    });

    const blocked = screen.getByRole("button", {
      name: "Cannot retire — return the asset first",
    });
    expect(blocked).toBeDisabled();
    // The reason is visible text at every width: `title` alone never opens
    // under a finger, and a greyed icon does not say there is one.
    const reason = screen.getByText(
      "Cannot retire or archive — return the asset first",
    );
    expect(reason.className).not.toMatch(/(^|\s)(\w+:)?hidden(\s|$)/);
  });
});

describe("an archived asset's header", () => {
  it("offers Delete Permanently only to an account the organization lets purge", () => {
    renderActions({ isArchived: true, canPurge: true });
    expect(
      screen.getByRole("button", { name: "Delete Permanently" }),
    ).toBeInTheDocument();
  });

  it("offers Restore alone when purging is not allowed", () => {
    renderActions({ isArchived: true, canPurge: false });
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete Permanently" }),
    ).not.toBeInTheDocument();
  });
});

/** No tooltip opens under a thumb, so every action is a word on a phone. */
describe("the asset's actions on a phone", () => {
  const openMenu = async () => {
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    return within(await screen.findByRole("dialog"));
  };
  const held = {
    status: "DEPLOYED",
    activeAssignment: {
      id: "a-1",
      item_id: "item-1",
      assigned_to_name: "Anna Kowalska",
      checked_in_at: null,
    },
  };

  it("fills Check Out in the bar and keeps the rest behind the three dots", async () => {
    mockPhoneViewport();
    renderActions();

    expect(
      within(screen.getByTestId("action-bar"))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Check Out"]);

    const menu = await openMenu();
    for (const word of ["Change status", "Edit", "Retire", "Archive"]) {
      expect(menu.getByRole("button", { name: word })).toBeEnabled();
    }
  });

  it("fills Return while somebody holds the asset, and says why the rest waits", async () => {
    mockPhoneViewport();
    const user = userEvent.setup();
    const onCheckin = vi.fn();
    renderActions({ ...held, onCheckin });

    const bar = within(screen.getByTestId("action-bar"));
    expect(bar.queryByText("Check Out")).not.toBeInTheDocument();
    await user.click(bar.getByRole("button", { name: "Return" }));
    expect(onCheckin).toHaveBeenCalledWith(held.activeAssignment);

    const menu = await openMenu();
    expect(menu.getByRole("button", { name: /^Retire/ })).toBeDisabled();
    expect(
      menu.getByText("Cannot retire — return the asset first"),
    ).toBeInTheDocument();
  });

  it("fills Record inspection for a failed asset, and says why its status waits", async () => {
    mockPhoneViewport();
    const user = userEvent.setup();
    const onRecordInspection = vi.fn();
    renderActions({ status: "OUT_OF_USE", onRecordInspection });

    const bar = within(screen.getByTestId("action-bar"));
    expect(bar.queryByText("Check Out")).not.toBeInTheDocument();
    await user.click(bar.getByRole("button", { name: "Record inspection" }));
    expect(onRecordInspection).toHaveBeenCalled();

    const menu = await openMenu();
    expect(menu.getByRole("button", { name: /^Change status/ })).toBeDisabled();
    expect(
      menu.getByText("An inspection with a passed result brings it back."),
    ).toBeInTheDocument();
  });

  it("keeps Return beside the inspection while a failed asset is still held", () => {
    mockPhoneViewport();
    renderActions({
      ...held,
      status: "OUT_OF_USE",
      onRecordInspection: vi.fn(),
    });

    const bar = within(screen.getByTestId("action-bar"));
    expect(
      bar.getByRole("button", { name: "Record inspection" }),
    ).toBeInTheDocument();
    expect(bar.getByRole("button", { name: "Return" })).toBeInTheDocument();
  });

  it("sets the status chosen in the sheet", async () => {
    mockPhoneViewport();
    const user = userEvent.setup();
    const onChangeStatus = vi.fn();
    renderActions({ onChangeStatus });

    const menu = await openMenu();
    await user.click(menu.getByRole("button", { name: "Change status" }));
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Maintenance" }),
    );
    expect(onChangeStatus).toHaveBeenCalledWith("MAINTENANCE");
  });
});

describe("the asset's dialogs when the window changes width", () => {
  it("keeps the question before a retired asset returns to service", async () => {
    const resize = mockResizableViewport();
    const user = userEvent.setup();
    renderActions({ status: "RETIRED" });
    await user.click(screen.getByRole("button", { name: "Change status" }));
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Available" }),
    );
    const question = screen.getByRole("alertdialog");

    resize(true);
    expect(screen.getByRole("alertdialog")).toBe(question);
  });

  it("keeps the status sheet opened from a phone's menu", async () => {
    const resize = mockResizableViewport();
    const user = userEvent.setup();
    renderActions();
    resize(true);
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Change status",
      }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Change status" });

    resize(false);
    expect(screen.getByRole("dialog", { name: "Change status" })).toBe(sheet);
  });
});
