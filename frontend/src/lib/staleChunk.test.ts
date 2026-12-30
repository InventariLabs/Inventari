import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useFormGuard } from "@/hooks/useFormGuard";
import {
  installStaleChunkRecovery,
  isStaleChunkError,
  RELOAD_GUARD_KEY,
  RELOAD_GUARD_MS,
} from "./staleChunk";

type Notice = {
  description: string;
  duration: number;
  action: { onClick: (event: { preventDefault: () => void }) => void };
};
const warning = vi.hoisted(() =>
  vi.fn<(message: string, notice: Notice) => void>(),
);
vi.mock("sonner", () => ({ toast: { warning } }));

function preloadError(payload: unknown): Event {
  const event = new Event("vite:preloadError", { cancelable: true });
  (event as Event & { payload?: unknown }).payload = payload;
  return event;
}

describe("isStaleChunkError", () => {
  it.each([
    "Failed to fetch dynamically imported module: https://x/assets/Launcher-abc.js",
    "error loading dynamically imported module: https://x/assets/Launcher-abc.js",
    "Importing a module script failed.",
    "Unable to preload CSS for /assets/Launcher-abc.css",
  ])("recognises %s", (message) => {
    expect(isStaleChunkError(new TypeError(message))).toBe(true);
  });

  it("leaves every other error alone", () => {
    expect(isStaleChunkError(new Error("planted: the screen broke"))).toBe(
      false,
    );
    expect(isStaleChunkError("a string")).toBe(false);
    expect(isStaleChunkError(null)).toBe(false);
  });
});

describe("installStaleChunkRecovery", () => {
  const reload = vi.fn();
  let uninstall: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    reload.mockClear();
    warning.mockClear();
    uninstall = installStaleChunkRecovery(reload);
  });
  afterEach(() => {
    uninstall();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("reloads once when a lazy chunk fails to load", () => {
    window.dispatchEvent(
      preloadError(
        new TypeError("Failed to fetch dynamically imported module"),
      ),
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload again while the guard is live, so a chunk that stays missing cannot loop", () => {
    const first = preloadError(
      new TypeError("Failed to fetch dynamically imported module"),
    );
    const second = preloadError(
      new TypeError("Failed to fetch dynamically imported module"),
    );
    window.dispatchEvent(first);
    window.dispatchEvent(second);
    expect(reload).toHaveBeenCalledTimes(1);
    // The second failure is left to the error screen: the event is not
    // swallowed, so the import still rejects.
    expect(second.defaultPrevented).toBe(false);
  });

  it("reloads again after the guard window, for a later deploy", () => {
    window.dispatchEvent(
      preloadError(new TypeError("Importing a module script failed.")),
    );
    vi.advanceTimersByTime(RELOAD_GUARD_MS + 1);
    window.dispatchEvent(
      preloadError(new TypeError("Importing a module script failed.")),
    );
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("does not reload when the guard cannot be stored", () => {
    const set = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("storage blocked");
      });
    window.dispatchEvent(
      preloadError(new TypeError("Importing a module script failed.")),
    );
    expect(reload).not.toHaveBeenCalled();
    set.mockRestore();
  });

  const lostChunk = () =>
    preloadError(new TypeError("Failed to fetch dynamically imported module"));

  /** Press the reload the notice offers, as sonner calls it. */
  function pressReload() {
    const preventDefault = vi.fn();
    warning.mock.lastCall![1].action.onClick({ preventDefault });
    return preventDefault;
  }

  it("leaves a filled form on screen and offers the reload instead", () => {
    const form = renderHook(() => useFormGuard(true, "Receipt"));

    window.dispatchEvent(lostChunk());

    expect(reload).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledWith(
      "A new version is ready",
      expect.objectContaining({
        description:
          "Reload the page to continue with the new version. A reload drops what is not saved.",
        duration: Infinity,
      }),
    );
    // The notice stays up, for a reader who answers "stay" to the browser.
    expect(pressReload()).toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
    form.unmount();
  });

  it("still counts a filled page under a clean sheet opened over it", () => {
    const page = renderHook(() => useFormGuard(true, "Receipt"));
    const sheet = renderHook(() => useFormGuard(false, "New supplier"));

    window.dispatchEvent(lostChunk());

    expect(reload).not.toHaveBeenCalled();
    sheet.unmount();
    page.unmount();
  });

  it("reloads again once the form is saved or gone", () => {
    const form = renderHook(({ dirty }) => useFormGuard(dirty, "Receipt"), {
      initialProps: { dirty: true },
    });
    form.rerender({ dirty: false });

    window.dispatchEvent(lostChunk());

    expect(reload).toHaveBeenCalledTimes(1);
    expect(warning).not.toHaveBeenCalled();
    form.unmount();
  });

  it("does not reload without a connection, which would leave the app", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

    window.dispatchEvent(lostChunk());

    expect(reload).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledExactlyOnceWith(
      "Part of the application did not load",
      expect.objectContaining({
        description:
          "Reload the page once the connection works. A reload drops what is not saved.",
      }),
    );
    // The one reload of the window is not spent on it.
    expect(sessionStorage.getItem(RELOAD_GUARD_KEY)).toBeNull();
  });

  it("keeps the timestamp under one key", () => {
    window.dispatchEvent(
      preloadError(new TypeError("Importing a module script failed.")),
    );
    expect(sessionStorage.getItem(RELOAD_GUARD_KEY)).not.toBeNull();
  });
});

describe("installStaleChunkRecovery — with no reload given", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reloads the browser page when a lazy chunk fails to load", () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    const uninstall = installStaleChunkRecovery();

    window.dispatchEvent(
      preloadError(
        new TypeError("Failed to fetch dynamically imported module"),
      ),
    );

    expect(reload).toHaveBeenCalledTimes(1);
    uninstall();
  });
});
