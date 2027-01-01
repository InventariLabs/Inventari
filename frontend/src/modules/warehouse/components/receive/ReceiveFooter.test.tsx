import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SHORT_QUERY } from "@/components/ui/ActionBar";
import { mockPhoneViewport } from "@/test/viewport";
import { ReceiveFooter } from "./ReceiveFooter";

const footer = (lineCount: number, untouched = false) => (
  <ReceiveFooter
    lineCount={lineCount}
    quantity={null}
    shortCount={0}
    fromOrder={false}
    untouched={untouched}
    problemText={null}
    postLabel="Receive"
    postError={null}
    canWrite
    savingDraft={false}
    posting={false}
    onFinishLater={vi.fn()}
    onPost={vi.fn()}
  />
);

describe("ReceiveFooter", () => {
  it("leaves a short screen to the source choice until a line is listed", () => {
    mockPhoneViewport(SHORT_QUERY);
    const { rerender } = render(footer(0));
    const bar = () => screen.getByTestId("action-bar");
    expect(bar()).not.toHaveClass("sticky");

    rerender(footer(1));
    expect(bar()).toHaveClass("sticky");
  });

  it("does not float over a short screen with only its order's lines", () => {
    mockPhoneViewport(SHORT_QUERY);
    const { rerender } = render(footer(2, true));
    const bar = () => screen.getByTestId("action-bar");
    expect(bar()).not.toHaveClass("sticky");

    rerender(footer(2));
    expect(bar()).toHaveClass("sticky");
  });
});
