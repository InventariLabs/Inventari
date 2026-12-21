import { render, screen, fireEvent, within } from "@/test/utils";
import { describe, it, expect, vi } from "vitest";
import { scanWithHardwareScanner } from "@/test/scanner";
import ScanCameraView from "./ScanCameraView";

/**
 * When the camera fails on a phone — permission denied, no camera,
 * device busy — the error overlay covered the whole view, and the manual code
 * entry only existed in the branch underneath it. That left no way to scan.
 */
const baseProps = {
  isCameraActive: false,
  scannerError: null as string | null,
  isTorchOn: false,
  storageContext: null,
  onBack: vi.fn(),
  onStartCamera: vi.fn(),
  onRestartCamera: vi.fn(),
  onToggleTorch: vi.fn(),
  onClearStorageContext: vi.fn(),
};

describe("ScanCameraView — the camera card's corners", () => {
  it("paints the card with the surface while the camera is off", () => {
    const { container } = render(<ScanCameraView {...baseProps} />);
    const reader = container.querySelector("#qr-reader")!;
    expect(reader).toHaveClass("bg-surface");
    expect(reader).not.toHaveClass("bg-black");
    expect(reader.parentElement).not.toHaveClass("bg-black");
  });

  it("paints the card black while the camera is running", () => {
    const { container } = render(
      <ScanCameraView {...baseProps} isCameraActive />,
    );
    expect(container.querySelector("#qr-reader")).toHaveClass("bg-black");
  });
});

describe("ScanCameraView — typing a code by hand", () => {
  it("is offered when the camera is not running", () => {
    render(<ScanCameraView {...baseProps} onManualCode={vi.fn()} />);

    expect(screen.getByTestId("manual-barcode-input")).toBeInTheDocument();
  });

  it("is still offered after the camera fails", () => {
    render(
      <ScanCameraView
        {...baseProps}
        scannerError="Permission denied"
        onManualCode={vi.fn()}
      />,
    );

    expect(screen.getByTestId("manual-barcode-input")).toBeInTheDocument();
  });

  it("submits the typed code from the error state", () => {
    const onManualCode = vi.fn();
    render(
      <ScanCameraView
        {...baseProps}
        scannerError="Permission denied"
        onManualCode={onManualCode}
      />,
    );

    const input = screen.getByTestId("manual-barcode-input");
    fireEvent.change(input, { target: { value: "5901234123457" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onManualCode).toHaveBeenCalledWith("5901234123457");
  });

  it("says a code is missing when Scan is pressed on an empty field", () => {
    const onManualCode = vi.fn();
    render(
      <ScanCameraView
        {...baseProps}
        scannerError="Permission denied"
        onManualCode={onManualCode}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Scan" }));

    const input = screen.getByTestId("manual-barcode-input");
    expect(screen.getByRole("alert")).toHaveTextContent("Type a code first");
    expect(input).toHaveFocus();
    expect(onManualCode).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "5" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("can be typed while the camera is running, for a label that will not scan", () => {
    const onManualCode = vi.fn();
    render(
      <ScanCameraView
        {...baseProps}
        isCameraActive
        onManualCode={onManualCode}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Type a code" }));
    const input = screen.getByTestId("manual-barcode-input");
    fireEvent.change(input, { target: { value: "STM-0001" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onManualCode).toHaveBeenCalledWith("STM-0001");
  });

  it("opens the sheet over the running camera with the focus in the code field, on a phone too", () => {
    render(
      <ScanCameraView {...baseProps} isCameraActive onManualCode={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Type a code" }));

    expect(screen.getByTestId("manual-barcode-input")).toHaveFocus();
  });

  it("opens the sheet outside the camera controls, which let no press through", () => {
    render(
      <ScanCameraView {...baseProps} isCameraActive onManualCode={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Type a code" }));

    // The controls overlay is `pointer-events-none` so the video stays
    // reachable around the buttons; a sheet inside it computes the same and
    // takes no touch at all.
    const dialog = screen.getByRole("dialog", { name: "Type a code" });
    expect(dialog.closest(".pointer-events-none")).toBeNull();
  });

  it("offers no way to type a code with the camera running when the caller cannot take one", () => {
    render(<ScanCameraView {...baseProps} isCameraActive />);

    expect(screen.queryByRole("button", { name: "Type a code" })).toBeNull();
  });

  it("hands over a code a hardware scanner reads, with the camera running", () => {
    const onManualCode = vi.fn();
    render(
      <ScanCameraView
        {...baseProps}
        isCameraActive
        onManualCode={onManualCode}
      />,
    );

    scanWithHardwareScanner("5901234123457", document.body);

    expect(onManualCode).toHaveBeenCalledTimes(1);
    expect(onManualCode).toHaveBeenCalledWith("5901234123457");
  });

  it("says a hardware scanner can be used where the code field is offered", () => {
    render(<ScanCameraView {...baseProps} onManualCode={vi.fn()} />);

    expect(
      screen.getByText("A barcode scanner can be used on this screen"),
    ).toBeInTheDocument();
  });

  it("puts the focus in the code field on a desktop, where a USB scanner types", () => {
    vi.mocked(window.matchMedia).mockImplementation(
      (query: string) =>
        ({
          matches: query === "(min-width: 768px)",
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    );
    try {
      render(<ScanCameraView {...baseProps} onManualCode={vi.fn()} />);

      expect(screen.getByTestId("manual-barcode-input")).toHaveFocus();
    } finally {
      vi.mocked(window.matchMedia).mockImplementation(
        (query: string) =>
          ({
            matches: false,
            media: query,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          }) as unknown as MediaQueryList,
      );
    }
  });

  it("leaves the focus alone on a phone, where it would cover the camera with a keyboard", () => {
    render(<ScanCameraView {...baseProps} onManualCode={vi.fn()} />);

    expect(screen.getByTestId("manual-barcode-input")).not.toHaveFocus();
  });

  it("stays out of the way when the caller cannot take a code", () => {
    render(<ScanCameraView {...baseProps} scannerError="Permission denied" />);

    expect(screen.queryByTestId("manual-barcode-input")).toBeNull();
  });

  // The other scanning screen. Its refusal overlay replaces the viewfinder and
  // its "aim at the code" line outright, so nothing here claims the camera is
  // looking while it has refused — the failure reaches the reader as the
  // device state, not as the wish to scan.
  it("takes the viewfinder down, not just the video, when the camera refuses", () => {
    render(
      <ScanCameraView
        {...baseProps}
        isCameraActive
        scannerError="This camera does not meet the scanner's requirements."
        onManualCode={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("scan-instructions")).not.toBeInTheDocument();
    expect(
      screen.getByText("This camera does not meet the scanner's requirements."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("You can also type the code by hand below."),
    ).toBeInTheDocument();
  });

  // html5-qrcode derives the decode region from the video's client size and
  // assumes the picture is scaled, not cropped. Forcing the video to cover the
  // screen made the decoder read a stretched slice whenever the stream's shape
  // differed from the screen's.
  it("does not force the video to fill and crop to the screen", () => {
    const { container } = render(
      <ScanCameraView {...baseProps} isCameraActive />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root.className).not.toMatch(/\[&_video\]/);
  });
});

describe("ScanCameraView — the place a scan files into", () => {
  const storageContext = { id: "rack", name: "Rack 7", icon: "📦" };

  it("is shown over the running camera", () => {
    render(
      <ScanCameraView
        {...baseProps}
        isCameraActive
        storageContext={storageContext}
      />,
    );

    const badge = screen.getByTestId("scan-storage-context");
    expect(within(badge).getByText("Scan location")).toBeVisible();
    expect(within(badge).getByText("Rack 7")).toBeVisible();
  });

  // The camera-off panel covers the whole viewfinder, so a badge left in the
  // HUD behind it is on the page and invisible to the reader.
  it("stays in sight in the panel that replaces the camera on a desktop", () => {
    render(<ScanCameraView {...baseProps} storageContext={storageContext} />);

    const panel = screen.getByTestId("scan-camera-off");
    expect(within(panel).getByTestId("scan-storage-context")).toBeVisible();
    expect(within(panel).getByText("Rack 7")).toBeVisible();
  });

  it("stays in sight beside a camera that refused", () => {
    render(
      <ScanCameraView
        {...baseProps}
        scannerError="Permission denied"
        storageContext={storageContext}
      />,
    );

    const panel = screen.getByTestId("scan-camera-error");
    expect(within(panel).getByTestId("scan-storage-context")).toBeVisible();
    expect(within(panel).getByText("Rack 7")).toBeVisible();
  });

  it("can be cleared from the panel that shows it", () => {
    const onClearStorageContext = vi.fn();
    render(
      <ScanCameraView
        {...baseProps}
        storageContext={storageContext}
        onClearStorageContext={onClearStorageContext}
      />,
    );

    const panel = screen.getByTestId("scan-camera-off");
    fireEvent.click(
      within(panel).getByRole("button", { name: "Clear the location" }),
    );

    expect(onClearStorageContext).toHaveBeenCalledTimes(1);
  });

  it("is absent when no place is set", () => {
    render(<ScanCameraView {...baseProps} />);

    expect(screen.queryByTestId("scan-storage-context")).toBeNull();
  });

  // In a column shorter than its content a flex child shrinks before the
  // column scrolls, which flattened the start button and the camera tile.
  it.each([
    ["scan-camera-off", null],
    ["scan-camera-error", "Permission denied"],
  ])("keeps the parts of %s their size in a short window", (id, error) => {
    render(<ScanCameraView {...baseProps} scannerError={error} />);

    expect(screen.getByTestId(id)).toHaveClass(
      "overflow-y-auto",
      "[&>*]:shrink-0",
    );
  });
});

describe("ScanCameraView — a refused code", () => {
  it("stays readable beside the manual field, with the search and a way to close it", () => {
    const onSearch = vi.fn();
    const onDismiss = vi.fn();
    render(
      <ScanCameraView
        {...baseProps}
        onManualCode={vi.fn()}
        lookupFailure={{ code: "NOPE-1", message: "Nothing matches", onSearch }}
        onDismissLookupFailure={onDismiss}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("NOPE-1");
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing matches");
    fireEvent.click(
      screen.getByRole("button", { name: "Search products for this code" }),
    );
    expect(onSearch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("is absent when nothing was refused", () => {
    render(<ScanCameraView {...baseProps} onManualCode={vi.fn()} />);

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
