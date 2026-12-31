import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ActionBar } from "@/components/ui/ActionBar";

describe("ActionBar", () => {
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
