import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import "@/i18n/config";
import { findPhoneScanner, mockPhoneViewport } from "@/test/viewport";
import { ScanCodeButton } from "./ScanCodeButton";

const camera = vi.hoisted(() => ({
  read: (_code: string) => {},
}));
vi.mock("@/hooks/useScanCamera", () => ({
  useScanCamera: (options: { onCodeScanned: (code: string) => void }) => {
    camera.read = options.onCodeScanned;
    return {
      isCameraActive: true,
      setIsCameraActive: vi.fn(),
      restartCamera: vi.fn(),
    };
  },
}));

describe("ScanCodeButton", () => {
  it("fills the field without the marks a GS1 code is read with", () => {
    const onCode = vi.fn();
    render(<ScanCodeButton label="Scan" onCode={onCode} />);

    camera.read("]C1010950600013435210L7\x1d17271231");

    expect(onCode).toHaveBeenCalledWith("010950600013435210L717271231");
  });

  it("fills a phone's screen, and gives it back once the code is read", async () => {
    mockPhoneViewport();
    const onCode = vi.fn();
    render(<ScanCodeButton label="Scan" onCode={onCode} />);

    await userEvent.click(screen.getByRole("button", { name: "Scan" }));
    await findPhoneScanner();
    act(() => camera.read("5901234123457"));

    expect(onCode).toHaveBeenCalledWith("5901234123457");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
