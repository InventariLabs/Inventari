import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { useFocusTrap } from "./useFocusTrap";

function TrapContainer({ isActive }: { isActive: boolean }) {
  const ref = useFocusTrap(isActive);
  return (
    <div ref={ref as React.RefObject<HTMLDivElement>}>
      <button>First</button>
      <button>Second</button>
      <button>Third</button>
    </div>
  );
}

describe("useFocusTrap", () => {
  it("returns a ref object", () => {
    let capturedRef: ReturnType<typeof useFocusTrap> | undefined;
    function Test() {
      capturedRef = useFocusTrap(false);
      return null;
    }
    render(<Test />);
    expect(capturedRef).toBeDefined();
    expect(capturedRef).toHaveProperty("current");
  });

  it("focuses first focusable element when activated", () => {
    render(<TrapContainer isActive={true} />);
    // After activation, first button should receive focus
    expect(document.activeElement?.textContent).toBe("First");
  });

  it("leaves the focus on a control inside that took it as it mounted", () => {
    function TrapWithField() {
      const ref = useFocusTrap(true);
      return (
        <div ref={ref as React.RefObject<HTMLDivElement>}>
          <button>Close</button>
          <input aria-label="Code" autoFocus />
        </div>
      );
    }
    render(<TrapWithField />);

    expect(screen.getByRole("textbox", { name: "Code" })).toHaveFocus();
  });

  it("turns round at the last Tab stop, not at a part only the arrows reach", () => {
    function TrapWithList() {
      const ref = useFocusTrap(true);
      return (
        <div ref={ref as React.RefObject<HTMLDivElement>}>
          <button>Close</button>
          <input aria-label="Search" />
          <button tabIndex={-1}>Row</button>
        </div>
      );
    }
    render(<TrapWithList />);

    const search = screen.getByRole("textbox", { name: "Search" });
    search.focus();
    fireEvent.keyDown(search, { key: "Tab" });
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();

    fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true });
    expect(search).toHaveFocus();
  });

  it("does not auto-focus when inactive", () => {
    const previousFocus = document.body;
    render(<TrapContainer isActive={false} />);
    expect(document.activeElement).toBe(previousFocus);
  });

  it("wraps Tab key from last to first element", () => {
    render(<TrapContainer isActive={true} />);
    const buttons = screen.getAllByRole("button");
    const lastButton = buttons[buttons.length - 1];

    lastButton.focus();
    expect(document.activeElement).toBe(lastButton);

    fireEvent.keyDown(document, { key: "Tab", shiftKey: false });
    expect(document.activeElement?.textContent).toBe("First");
  });

  it("wraps Shift+Tab key from first to last element", () => {
    render(<TrapContainer isActive={true} />);
    const buttons = screen.getAllByRole("button");
    const firstButton = buttons[0];

    firstButton.focus();
    expect(document.activeElement).toBe(firstButton);

    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement?.textContent).toBe("Third");
  });

  it("hands the focus back to the opener when a field took it as the sheet mounted", () => {
    function Page() {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          {open && <Sheetlike onClose={() => setOpen(false)} />}
        </>
      );
    }
    function Sheetlike({ onClose }: { onClose: () => void }) {
      const ref = useFocusTrap(true);
      return (
        <div ref={ref as React.RefObject<HTMLDivElement>}>
          <button onClick={onClose}>Close</button>
          <input aria-label="Code" autoFocus />
        </div>
      );
    }
    render(<Page />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole("textbox", { name: "Code" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(opener).toHaveFocus();
  });
});

describe("useFocusTrap — focus stays in the open panel", () => {
  it("brings focus back once it has got behind the panel", () => {
    render(
      <>
        <button>Behind</button>
        <TrapContainer isActive={true} />
      </>,
    );
    screen.getByRole("button", { name: "Behind" }).focus();

    fireEvent.keyDown(document, { key: "Tab" });

    expect(screen.getByRole("button", { name: "First" })).toHaveFocus();
  });

  it("wraps at the last control Tab can reach, not at one it skips", () => {
    function TrapWithSkipped() {
      const ref = useFocusTrap(true);
      return (
        <div ref={ref as React.RefObject<HTMLDivElement>}>
          <button>First</button>
          <button>Last reached</button>
          <button tabIndex={-1}>Skipped</button>
        </div>
      );
    }
    render(<TrapWithSkipped />);
    screen.getByRole("button", { name: "Last reached" }).focus();

    fireEvent.keyDown(document, { key: "Tab" });

    expect(screen.getByRole("button", { name: "First" })).toHaveFocus();
  });

  it("leaves a stray focus to the newest of two panels", () => {
    function Panel({ name }: { name: string }) {
      const ref = useFocusTrap(true);
      return (
        <div ref={ref as React.RefObject<HTMLDivElement>} role="dialog">
          <button>{name}</button>
        </div>
      );
    }
    render(
      <>
        <Panel name="Under" />
        <Panel name="On top" />
      </>,
    );
    (document.activeElement as HTMLElement).blur();

    fireEvent.keyDown(document, { key: "Tab" });

    expect(screen.getByRole("button", { name: "On top" })).toHaveFocus();
  });
});
