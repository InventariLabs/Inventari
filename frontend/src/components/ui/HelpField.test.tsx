import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { HelpField } from "./HelpField";

const SENTENCE = "Days the product stays good once opened.";

function draw() {
  render(
    <>
      <HelpField label="After opening" help={SENTENCE} htmlFor="days">
        <input id="days" />
      </HelpField>
      <button type="button">elsewhere</button>
    </>,
  );
  return screen.getByRole("button", { expanded: false });
}

describe("HelpField", () => {
  it("names its field and keeps the sentence away until asked", () => {
    draw();
    expect(screen.getByLabelText("After opening")).toBeInTheDocument();
    expect(screen.queryByText(SENTENCE)).not.toBeInTheDocument();
  });

  it("opens on a click and closes on the next one", async () => {
    const user = userEvent.setup();
    const help = draw();

    await user.click(help);
    expect(screen.getByText(SENTENCE)).toBeInTheDocument();
    expect(help).toHaveAttribute("aria-expanded", "true");

    await user.click(help);
    expect(screen.queryByText(SENTENCE)).not.toBeInTheDocument();
  });

  it("opens when the keyboard reaches it and closes when it leaves", async () => {
    const user = userEvent.setup();
    const help = draw();

    await user.tab();
    expect(help).toHaveFocus();
    expect(help).toHaveAccessibleDescription(SENTENCE);

    await user.tab();
    await user.tab();
    expect(screen.queryByText(SENTENCE)).not.toBeInTheDocument();
  });
});
