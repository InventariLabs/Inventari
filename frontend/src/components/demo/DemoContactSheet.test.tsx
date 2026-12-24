import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@/test/utils";
import { DemoContactSheet } from "./DemoContactSheet";

const ADDRESS = "contact@inventari.app";

describe("DemoContactSheet", () => {
  afterEach(() => vi.restoreAllMocks());

  it("says what helps and holds no field a visitor could type into", () => {
    render(<DemoContactSheet onClose={vi.fn()} />);

    expect(
      screen.getByText(/collecting opinions and suggestions/),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(
      [
        "what you are trying to do",
        "where it stopped",
        "whether we may reply to the address you write from",
      ],
    );
    // The demo's privacy page promises that a letter does not pass the app.
    const fields = screen.getAllByRole("textbox");
    expect(fields).toHaveLength(1);
    expect(fields[0]).toHaveValue(ADDRESS);
    expect(fields[0]).toHaveAttribute("readonly");
  });

  it("opens the mail program with a subject and an empty body", () => {
    render(<DemoContactSheet onClose={vi.fn()} />);

    expect(
      screen.getByRole("link", { name: "Open mail program" }),
    ).toHaveAttribute(
      "href",
      `mailto:${ADDRESS}?subject=Inventari%3A%20question%20or%20feedback`,
    );
  });

  it("leads to the discussions and sends a security problem to its policy", () => {
    render(<DemoContactSheet onClose={vi.fn()} />);

    const repository = "https://github.com/InventariLabs/Inventari";
    const discussions = screen.getByRole("link", {
      name: "Discussions on GitHub",
    });
    expect(discussions).toHaveAttribute("href", `${repository}/discussions`);
    expect(discussions.parentElement).toHaveTextContent(
      /needs a GitHub account/,
    );
    const policy = screen.getByRole("link", { name: "Security policy" });
    expect(policy).toHaveAttribute("href", `${repository}/security/policy`);
    for (const link of [discussions, policy]) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("copies the address and says so", async () => {
    const user = userEvent.setup();
    render(<DemoContactSheet onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Copy" }));

    expect(
      await screen.findByRole("button", { name: "Copied" }),
    ).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(ADDRESS);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks to copy by hand when the browser refuses the clipboard", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(
      new Error("denied"),
    );
    render(<DemoContactSheet onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Copy" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /copy it by hand/,
    );
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
    // By hand is one press: the field selects the whole address.
    const field = screen.getByRole<HTMLInputElement>("textbox");
    await user.click(field);
    await waitFor(() =>
      expect(
        field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0),
      ).toBe(ADDRESS),
    );
  });

  it("closes on Escape and on its Close button", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<DemoContactSheet onClose={onClose} />);

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    // The header's cross and the footer's button carry the same name.
    await user.click(screen.getAllByRole("button", { name: "Close" })[1]);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
