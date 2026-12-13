import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AssetStatusMenu } from "./AssetStatusMenu";
import { render } from "@/test/utils";

/**
 * "Checked Out" is the reader-facing name of DEPLOYED (equipment i18n). The
 * menu lists the current status even when it cannot set it, so the reader
 * always sees where they stand.
 */
describe("AssetStatusMenu", () => {
  it("offers no other status on a handed-out asset, and says why", async () => {
    // Both wait for the checkin: the server refuses "Available" until then,
    // and the overview keeps counting a held asset as deployed. The absent
    // rows explain themselves, the way retire does.
    const user = userEvent.setup();
    render(
      <AssetStatusMenu
        currentStatus="DEPLOYED"
        handedOut
        onChangeStatus={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Change status" }));
    const menu = screen.getByRole("menu");
    expect(menu).toHaveTextContent("Checked Out");
    expect(menu).toHaveTextContent(
      "Cannot change the status — return the asset first",
    );
    expect(
      screen.queryByRole("menuitemradio", { name: "Available" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitemradio", { name: "Maintenance" }),
    ).not.toBeInTheDocument();
  });

  it("still offers maintenance while the asset is in stock", async () => {
    const user = userEvent.setup();
    render(
      <AssetStatusMenu currentStatus="AVAILABLE" onChangeStatus={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "Change status" }));
    expect(screen.getByRole("menu")).toHaveTextContent("Maintenance");
  });

  it("opens a menu placed against the screen, not hung from the button", async () => {
    // Hung from the button's right edge it started left of a phone's screen.
    // jsdom has no layout, so this pins what lets the menu move: it is drawn
    // outside the header, by the popover that keeps it inside the viewport.
    const user = userEvent.setup();
    const { container } = render(
      <AssetStatusMenu currentStatus="AVAILABLE" onChangeStatus={vi.fn()} />,
    );
    const trigger = screen.getByRole("button", { name: "Change status" });

    await user.click(trigger);
    expect(container).not.toContainElement(screen.getByRole("menu"));
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
