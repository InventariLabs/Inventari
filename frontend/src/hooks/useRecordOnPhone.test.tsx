import { describe, it, expect } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { useRecordOnPhone } from "@/hooks/useRecordOnPhone";
import { mockResizableViewport } from "@/test/viewport";

function Probe({
  dialog = false,
  holds = false,
}: {
  dialog?: boolean;
  holds?: boolean;
}) {
  const phone = useRecordOnPhone();
  return (
    <>
      <p>{phone ? "rows" : "cards"}</p>
      <input aria-label="quantity" />
      {dialog && <div role="dialog" aria-modal="true" />}
      <form data-holds-input={holds || undefined} />
    </>
  );
}

describe("useRecordOnPhone", () => {
  it("follows the width while nothing is open", () => {
    const setPhone = mockResizableViewport();
    render(<Probe />);

    setPhone(true);
    expect(screen.getByText("rows")).toBeInTheDocument();
    setPhone(false);
    expect(screen.getByText("cards")).toBeInTheDocument();
  });

  it("keeps its shape under an open dialog and changes once it closes", async () => {
    const setPhone = mockResizableViewport();
    const { rerender } = render(<Probe dialog />);

    setPhone(true);
    expect(screen.getByText("cards")).toBeInTheDocument();

    rerender(<Probe />);
    expect(await screen.findByText("rows")).toBeInTheDocument();
  });

  it("keeps its shape while a field is being typed in", async () => {
    const setPhone = mockResizableViewport();
    render(<Probe />);
    act(() => screen.getByLabelText("quantity").focus());

    setPhone(true);
    expect(screen.getByText("cards")).toBeInTheDocument();

    act(() => screen.getByLabelText("quantity").blur());
    expect(await screen.findByText("rows")).toBeInTheDocument();
  });

  it("keeps its shape while a form holds input, wherever the focus is", async () => {
    const setPhone = mockResizableViewport();
    const { rerender } = render(<Probe holds />);

    setPhone(true);
    expect(screen.getByText("cards")).toBeInTheDocument();

    rerender(<Probe />);
    expect(await screen.findByText("rows")).toBeInTheDocument();
  });
});
