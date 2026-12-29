import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import AppToaster from "@/components/AppToaster";
import { PHONE_QUERY } from "@/components/ui/ActionBar";

/**
 * jsdom lays nothing out, so every box here is stated: a 768 px window, a
 * notification 60 px tall, and whatever a case puts on the screen. That a real
 * screen's boxes keep apart is `tests/e2e/phone-notifications.spec.ts`.
 */

// The setup file answers "no" to every query; a phone says yes to one.
let desktop: (query: string) => MediaQueryList;

beforeAll(() => {
  desktop = vi.mocked(window.matchMedia).getMockImplementation()!;
});

function onAPhone() {
  vi.mocked(window.matchMedia).mockImplementation((query) => ({
    ...desktop(query),
    matches: query === PHONE_QUERY,
  }));
}

function place(tag: string, top: number, bottom: number): HTMLElement {
  const element = document.createElement(tag);
  element.getBoundingClientRect = () =>
    ({ top, bottom, height: bottom - top }) as DOMRect;
  document.body.append(element);
  placed.push(element);
  return element;
}

const placed: HTMLElement[] = [];

async function notify() {
  render(<AppToaster />);
  await act(async () => {
    toast.success("Saved");
  });
  await waitFor(() => expect(toaster()).not.toBeNull());
}

const toaster = () => document.querySelector("[data-sonner-toaster]");

const frames = () =>
  act(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );

const bottomEdge = () =>
  document.documentElement.style.getPropertyValue("--toast-bottom");

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(60);
});

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  placed.splice(0).forEach((element) => element.remove());
  document.documentElement.style.removeProperty("--toast-bottom");
  vi.mocked(window.matchMedia).mockImplementation(desktop);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("where a notification stands on a phone", () => {
  beforeEach(onAPhone);

  it("is at the bottom of the screen", async () => {
    await notify();

    expect(toaster()).toHaveAttribute("data-y-position", "bottom");
    expect(toaster()).toHaveAttribute("data-x-position", "center");
  });

  it("stands above a bar that a module marks as its own", async () => {
    place("div", 700, 768).setAttribute("data-keep-clear", "");

    await notify();

    await waitFor(() => expect(bottomEdge()).toBe("76px"));
  });

  it("follows the bar when the screen changes under it", async () => {
    await notify();
    await waitFor(() => expect(bottomEdge()).toBe("8px"));

    place("div", 640, 768).setAttribute("data-keep-clear", "");

    await waitFor(() => expect(bottomEdge()).toBe("136px"));
  });

  it("leaves room for the stack to open out", async () => {
    // 120px free under this field: enough for one notification, and for two
    // as they lie stacked, not for two opened out.
    place("div", 600, 640).setAttribute("data-keep-clear", "");
    await notify();
    await waitFor(() => expect(bottomEdge()).toBe("8px"));

    await act(async () => {
      toast.success("Saved again");
    });

    await waitFor(() => expect(bottomEdge()).toBe("176px"));
  });

  it("stands as stacked where the opened stack has no room", async () => {
    // 84px over this box: room for two stacked, not for two opened out.
    place("div", 100, 676).setAttribute("data-keep-clear", "");
    await notify();

    await act(async () => {
      toast.success("Saved again");
    });

    await waitFor(() => expect(bottomEdge()).toBe("676px"));
  });

  it("is cut to the tallest free stretch rather than cover the title", async () => {
    // A title, a focused field and a bar leave 127, 112 and 64px: none holds a
    // notification 170px tall.
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(170);
    place("h1", 72, 100);
    place("input", 220, 256).focus();
    const bar = place("div", 391, 768);
    bar.setAttribute("data-keep-clear", "");
    await notify();
    const shown = () =>
      document.querySelector<HTMLElement>("[data-sonner-toast]")!;

    const text = shown().querySelector<HTMLElement>("[data-content]")!;

    await waitFor(() => expect(text.style.maxHeight).toBe("114px"));
    expect(shown()).toHaveAttribute("data-cramped");
    expect(bottomEdge()).toBe("385px");

    // Sonner reads heights again from the cut notification; its text still
    // counts whole, so the limit holds.
    Object.defineProperties(text, {
      scrollHeight: { value: 156 },
      clientHeight: { value: 100 },
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(114);
    shown().style.setProperty("--initial-height", "114px");
    await frames();
    expect(text.style.maxHeight).toBe("114px");

    // A finger on the scrolling text starts no swipe.
    const pressed = vi.fn();
    shown().addEventListener("pointerdown", pressed);
    fireEvent.pointerDown(text);
    expect(pressed).not.toHaveBeenCalled();

    // With the bar gone there is room for all of it again.
    bar.remove();

    await waitFor(() => expect(text.style.maxHeight).toBe(""));
    expect(shown()).not.toHaveAttribute("data-cramped");
  });

  it("leaves the focused field uncovered", async () => {
    place("input", 720, 750).focus();

    await notify();

    await waitFor(() => expect(bottomEdge()).toBe("56px"));
  });

  it("stays above the on-screen keyboard", async () => {
    vi.stubGlobal("visualViewport", { height: 400, offsetTop: 0 });

    await notify();

    await waitFor(() => expect(bottomEdge()).toBe("376px"));
  });

  it("goes to the top while a dialog is open", async () => {
    const dialog = place("div", 200, 768);
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");

    await notify();

    await waitFor(() =>
      expect(toaster()).toHaveAttribute("data-y-position", "top"),
    );
  });
});

describe("where a notification stands on a desktop", () => {
  it("is top right, below the header", async () => {
    await notify();

    expect(toaster()).toHaveAttribute("data-y-position", "top");
    expect(toaster()).toHaveAttribute("data-x-position", "right");
    expect(toaster()).toHaveStyle({ top: "72px" });
    expect(bottomEdge()).toBe("");
  });
});
