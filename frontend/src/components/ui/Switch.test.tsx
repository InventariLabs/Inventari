import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen } from "@/test/utils";
import { Switch } from "./Switch";

describe("Switch", () => {
  it("is a switch named by its label, turned by a tap on the words", async () => {
    const onCheckedChange = vi.fn();
    const user = userEvent.setup();
    render(
      <Switch
        label="Show used up"
        checked={false}
        onCheckedChange={onCheckedChange}
      />,
    );

    expect(
      screen.getByRole("switch", { name: "Show used up" }),
    ).not.toBeChecked();
    await user.click(screen.getByText("Show used up"));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });
});
