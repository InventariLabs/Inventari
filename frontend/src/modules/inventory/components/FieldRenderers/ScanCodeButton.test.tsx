import { render } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import "@/i18n/config";
import { ScanCodeButton } from "./ScanCodeButton";

const camera = vi.hoisted(() => ({
  read: (_code: string) => {},
}));
vi.mock("@/hooks/useScanCamera", () => ({
  useScanCamera: (options: { onCodeScanned: (code: string) => void }) => {
    camera.read = options.onCodeScanned;
    return { setIsCameraActive: vi.fn() };
  },
}));

describe("ScanCodeButton", () => {
  it("fills the field without the marks a GS1 code is read with", () => {
    const onCode = vi.fn();
    render(<ScanCodeButton label="Scan" onCode={onCode} />);

    camera.read("]C1010950600013435210L7\x1d17271231");

    expect(onCode).toHaveBeenCalledWith("010950600013435210L717271231");
  });
});
