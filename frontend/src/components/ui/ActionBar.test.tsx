import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ActionBar, PHONE_QUERY, SHORT_QUERY } from "@/components/ui/ActionBar";
import { mockPhoneViewport } from "@/test/viewport";

const next = { label: "Receive", onClick: () => {} };

describe("ActionBar", () => {
  it("floats on a short screen once something is entered", () => {
    mockPhoneViewport(SHORT_QUERY);
    render(<ActionBar next={next} />);
    expect(screen.getByTestId("action-bar")).toHaveClass("sticky");
  });

  it("floats over a tall screen with nothing entered", () => {
    render(<ActionBar next={next} nothingEntered />);
    expect(screen.getByTestId("action-bar")).toHaveClass("sticky");
  });

  it("stands at the end of a short screen with nothing entered", () => {
    mockPhoneViewport(SHORT_QUERY);
    render(<ActionBar next={next} nothingEntered className="bottom-0" />);
    const bar = screen.getByTestId("action-bar");
    expect(bar).toHaveClass("static");
    expect(bar).not.toHaveClass("sticky");
  });

  it("is not fixed to a phone held sideways with nothing entered", () => {
    // A 667x375 screen is below `md` as well as short.
    mockPhoneViewport(SHORT_QUERY);
    const short = vi.mocked(window.matchMedia).getMockImplementation()!;
    vi.mocked(window.matchMedia).mockImplementation((query) => ({
      ...short(query),
      matches: query === SHORT_QUERY || query === PHONE_QUERY,
    }));
    render(<ActionBar next={next} nothingEntered />);
    expect(screen.getByTestId("action-bar")).not.toHaveClass("fixed");
  });

  it.each([true, false])(
    "links a button to the words that say what it waits for (inline: %s)",
    (inline) => {
      render(
        <>
          <p id="reason">Say how much came out.</p>
          <ActionBar
            inline={inline}
            next={{
              label: "Finish",
              onClick: () => {},
              disabled: true,
              describedBy: "reason",
            }}
          />
        </>,
      );
      expect(
        screen.getByRole("button", { name: "Finish" }),
      ).toHaveAccessibleDescription("Say how much came out.");
    },
  );
});
