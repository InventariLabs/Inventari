import { act, render, waitFor } from "@testing-library/react";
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
