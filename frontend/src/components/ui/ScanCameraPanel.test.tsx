import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScanCameraPanel } from "@/components/ui/ScanCameraPanel";
import { mockPhoneViewport, mockWideViewport } from "@/test/viewport";

const torch = vi.hoisted(() => ({ available: true }));
vi.mock("@/hooks/useTorchAvailable", () => ({
  useTorchAvailable: () => torch.available,
}));

const base = {
  open: true,
  scannerError: null,
  isCameraActive: true,
  isTorchOn: false,
  onRetry: vi.fn(),
  onToggleTorch: vi.fn(),
  onClose: vi.fn(),
};

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  window.matchMedia = vi.fn();
});

afterEach(() => {
  window.matchMedia = originalMatchMedia;
  vi.clearAllMocks();
  torch.available = true;
});

describe("ScanCameraPanel from md up", () => {
  beforeEach(() => mockWideViewport("(min-width: 768px)"));

  it("stays a panel in the page and leaves the answer to the page", () => {
    render(
      <ScanCameraPanel {...base} status="3 products" onManualCode={vi.fn()}>
        <p>Dates 500 g</p>
      </ScanCameraPanel>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.getElementById("qr-reader")).toBeInTheDocument();
    expect(screen.queryByText("Dates 500 g")).toBeNull();
    expect(screen.queryByText("3 products")).toBeNull();
    expect(screen.queryByRole("button", { name: "Type a code" })).toBeNull();
  });

  it("draws no torch button on a camera that has no torch", () => {
    torch.available = false;
    render(<ScanCameraPanel {...base} />);
    const videoBox = document.getElementById("qr-reader")!.parentElement!;
    expect(within(videoBox).queryByRole("button")).toBeNull();
  });

  it("names its close button for the camera, not for whatever holds it", () => {
    // Inside a sheet the sheet's own button is "Close"; two buttons of one
    // name left a screen reader and a test unable to tell them apart.
    render(<ScanCameraPanel {...base} />);
    expect(
      screen.getByRole("button", { name: "Close camera view" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("keeps the refusal text clear of the close button on both sides", () => {
    render(<ScanCameraPanel {...base} scannerError="Allow the camera" />);
    const text = screen.getByText("Allow the camera");
    // The button is 2rem wide, 0.5rem from the edge: 3rem of padding on
    // each side keeps centred text out from under it.
    expect(text.parentElement).toHaveClass("px-12");
  });

  it("puts the torch on the video's own box, narrow like the video, not on the wide panel", () => {
    render(<ScanCameraPanel {...base} />);
    const videoBox = document.getElementById("qr-reader")!.parentElement!;
    expect(videoBox).toHaveClass("relative", "mx-auto", "max-w-sm");
    // The only button besides "close" is the torch.
    expect(within(videoBox).getAllByRole("button")).toHaveLength(1);
  });
});

describe("ScanCameraPanel on a phone", () => {
  beforeEach(() => mockPhoneViewport());

  const camera = () => screen.getByRole("dialog", { name: "Scanner" });

  it("fills the screen, outside the page it was opened from", () => {
    const { container } = render(
      <main>
        <ScanCameraPanel {...base} />
      </main>,
    );
    expect(container).not.toContainElement(camera());
    expect(camera().parentElement).toHaveClass("fixed", "inset-0");
    expect(
      within(camera()).getByText("Point the camera at the code"),
    ).toBeVisible();
  });

  it("keeps the torch, the way back and typing a code by hand", async () => {
    const user = userEvent.setup();
    const onManualCode = vi.fn();
    render(<ScanCameraPanel {...base} onManualCode={onManualCode} />);

    await user.click(screen.getByRole("button", { name: "Turn the light on" }));
    expect(base.onToggleTorch).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Type a code" }));
    await user.type(
      await screen.findByTestId("manual-barcode-input"),
      "5901234123457{Enter}",
    );
    expect(onManualCode).toHaveBeenCalledWith("5901234123457");

    await user.click(screen.getByRole("button", { name: "Close camera view" }));
    expect(base.onClose).toHaveBeenCalledTimes(1);
  });

  it("says why the camera refused and offers to try again", async () => {
    const user = userEvent.setup();
    render(<ScanCameraPanel {...base} scannerError="Allow the camera" />);
    expect(within(camera()).getByText("Allow the camera")).toBeVisible();
    expect(document.getElementById("qr-reader")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(base.onRetry).toHaveBeenCalledTimes(1);
  });

  it("answers a code over the running camera, with the progress in sight", () => {
    render(
      <ScanCameraPanel
        {...base}
        status="3 products"
        actions={<button type="button">Finish</button>}
      >
        <p>Dates 500 g</p>
      </ScanCameraPanel>,
    );
    const answer = screen.getByTestId("scan-answer");
    expect(within(answer).getByText("Dates 500 g")).toBeVisible();
    expect(
      within(answer).getByRole("button", { name: "Finish" }),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("3 products");
    expect(document.getElementById("qr-reader")).toBeInTheDocument();
    expect(screen.queryByText("Point the camera at the code")).toBeNull();
  });

  it("gives the one reader to the camera opened last, and back when it closes", () => {
    const pair = (second: boolean) => (
      <>
        <ScanCameraPanel {...base} status="session" />
        <ScanCameraPanel {...base} open={second} status="lot" />
      </>
    );
    const { rerender } = render(pair(true));
    const readers = () => document.querySelectorAll("#qr-reader");
    const holder = () => readers()[0].closest('[role="dialog"]') as HTMLElement;
    expect(readers()).toHaveLength(1);
    expect(holder()).toHaveTextContent("lot");
    rerender(pair(false));
    expect(readers()).toHaveLength(1);
    expect(holder()).toHaveTextContent("session");
  });
});
