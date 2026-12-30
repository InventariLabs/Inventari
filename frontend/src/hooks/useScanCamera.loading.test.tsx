/**
 * The camera code is fetched as soon as a camera is asked for, not after the
 * pause before it starts. A file of its own: a mocked module loads once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

import { useScanCamera } from "./useScanCamera";

const loaded = vi.hoisted(() => ({ camera: false }));
vi.mock("html5-qrcode", () => {
  loaded.camera = true;
  return { Html5Qrcode: class {}, Html5QrcodeSupportedFormats: {} };
});
vi.mock("@/hooks/qrFallback", () => ({ decodeQrFallback: vi.fn() }));

const reader = document.createElement("div");
reader.id = "qr-reader";

beforeEach(() => {
  vi.stubGlobal("innerWidth", 390);
  document.body.append(reader);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  reader.remove();
});

describe("useScanCamera", () => {
  it("asks for the camera code without waiting to start", async () => {
    const { unmount } = renderHook(() =>
      useScanCamera({ onCodeScanned: vi.fn() }),
    );

    // No time passes on the fake clock.
    await vi.dynamicImportSettled();

    expect(loaded.camera).toBe(true);
    unmount();
  });
});
