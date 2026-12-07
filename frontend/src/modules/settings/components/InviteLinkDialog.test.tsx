import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/utils";
import InviteLinkDialog from "./InviteLinkDialog";

/**
 * The hint names the recovery that exists: the invitation's row menu offers
 * Copy link, and the API returns the code for as long as the invitation is
 * pending. This test holds that shape: no claim that the link cannot be
 * copied again, the promise of a second copy stays on the screen, and the
 * button delivers it.
 */

const writeText = vi.fn().mockResolvedValue(undefined);

const stubClipboard = (value: unknown) =>
  Object.defineProperty(navigator, "clipboard", {
    value,
    configurable: true,
  });

beforeAll(() => {
  stubClipboard({ writeText });
});

afterEach(() => {
  stubClipboard({ writeText });
  writeText.mockClear();
});

function renderDialog() {
  return renderWithProviders(
    <InviteLinkDialog
      email="kolega@example.com"
      link="https://app.example.com/register?code=abc123"
      onClose={vi.fn()}
    />,
  );
}

describe("InviteLinkDialog", () => {
  it("offers the copy again instead of claiming there is no second chance", () => {
    renderDialog();

    expect(
      screen.getByText(/while the invitation is pending/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/no second chance/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /copy link/i }),
    ).toBeInTheDocument();
  });

  it("copies the link when the reader asks for the second copy", async () => {
    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));

    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        "https://app.example.com/register?code=abc123",
      ),
    );
  });

  it("breaks the link at its separators, never inside the code", () => {
    renderDialog();

    const code = screen.getByText(
      "https://app.example.com/register?code=abc123",
    );
    // A break-anywhere rule cut the code in half at phone width, so a reader
    // carrying the link by hand could copy the wrong characters.
    expect(code).toHaveClass("break-words");
    expect(code).not.toHaveClass("break-all");
    expect(code.querySelectorAll("wbr").length).toBeGreaterThan(0);
  });

  it("says the link can be carried by hand when the copy does not land", async () => {
    // This organization sends no mail, so the link is the only way to a
    // second user — a copy that did not land has to point at the value
    // rather than change the button and say nothing.
    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });

    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));

    expect(
      await screen.findByTestId("copy-link-manual-hint"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^copied$/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("https://app.example.com/register?code=abc123"),
    ).toBeInTheDocument();
  });
});
