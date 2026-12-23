import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { TemplatePreviewFrame } from "./TemplatePreviewFrame";
import { templatesApi } from "@/modules/shared/lib/templates";
import { withLanguage } from "@/test/mocks/i18n";

vi.mock("@/modules/shared/lib/templates", () => ({
  templatesApi: { preview: vi.fn() },
}));

const renderFrame = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TemplatePreviewFrame module="warehouse" bodyHtml="<h1>x</h1>" />
    </QueryClientProvider>,
  );

/** jsdom lays nothing out, so the width the frame measures is stated here. */
const inFrameOfWidth = async (width: number, run: () => Promise<void>) => {
  const clientWidth = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "clientWidth",
  );
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => width,
  });
  try {
    await run();
  } finally {
    if (clientWidth)
      Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidth);
  }
};

const axiosError = (detail: unknown, status = 422) =>
  Object.assign(new Error("Request failed with status code " + status), {
    isAxiosError: true,
    response: { status, data: { detail } },
  });

describe("TemplatePreviewFrame — a failed render says why", () => {
  beforeEach(() => {
    vi.mocked(templatesApi.preview).mockReset();
  });

  it("shows the backend's reason, which names the Jinja problem", async () => {
    vi.mocked(templatesApi.preview).mockRejectedValue(
      axiosError(
        "Template could not be rendered: unexpected 'end of template', expected 'endfor'",
      ),
    );
    renderFrame();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("unexpected 'end of template'");
  });

  it("keeps the neutral sentence when the error carries nothing", async () => {
    vi.mocked(templatesApi.preview).mockRejectedValue(
      axiosError({ detail: ["not", "a", "message"] }),
    );
    renderFrame();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This layout does not render.",
    );
  });

  it("does not call the layout broken when the server failed", async () => {
    vi.mocked(templatesApi.preview).mockRejectedValue(axiosError(null, 500));
    renderFrame();

    const alert = await screen.findByRole("alert");
    expect(alert).not.toHaveTextContent("This layout does not render.");
    expect(alert).toHaveTextContent(/server problem/);
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("renders the preview html through the frame", async () => {
    vi.mocked(templatesApi.preview).mockResolvedValue("<html>ok</html>");
    renderFrame();

    await screen.findByTitle(/template/i);
    await vi.waitFor(() => {
      const frame = screen.getByTitle(/template/i) as HTMLIFrameElement;
      expect(frame.getAttribute("srcdoc")).toContain("<html>ok</html>");
    });
  });

  it("lays the sheet out at paper width and scales it down to the frame", async () => {
    vi.mocked(templatesApi.preview).mockResolvedValue("<html>ok</html>");
    renderFrame();

    const frame = (await screen.findByTitle(/template/i)) as HTMLIFrameElement;
    // Millimetre-sized codes cannot shrink inside a 390 px viewport; the
    // whole sheet keeps A4's layout width and is transformed to fit.
    expect(frame).toHaveStyle({ width: "794px" });
    expect(frame.parentElement).toHaveClass("overflow-hidden");
  });

  it("scales by the frame's own width", async () => {
    vi.mocked(templatesApi.preview).mockResolvedValue("<html>ok</html>");

    await inFrameOfWidth(397, async () => {
      renderFrame();

      const frame = (await screen.findByTitle(
        /template/i,
      )) as HTMLIFrameElement;
      await vi.waitFor(() => expect(frame.style.transform).toBe("scale(0.5)"));
      expect(frame.style.height).toBe("200%");
    });
  });

  it("offers a narrow frame the sheet at its own size, and back", async () => {
    vi.mocked(templatesApi.preview).mockResolvedValue("<html>ok</html>");

    await inFrameOfWidth(397, async () => {
      renderFrame();
      const frame = (await screen.findByTitle(
        /template/i,
      )) as HTMLIFrameElement;

      // Half size cannot be read: the sheet opens at paper size, scrolled.
      fireEvent.click(
        await screen.findByRole("button", { name: "Show at full size" }),
      );
      expect(frame.style.transform).toBe("scale(1)");
      expect(frame.parentElement).toHaveClass("overflow-auto");

      fireEvent.click(screen.getByRole("button", { name: "Fit to width" }));
      expect(frame.style.transform).toBe("scale(0.5)");
      expect(frame.parentElement).toHaveClass("overflow-hidden");
    });
  });

  it("offers no zoom where the sheet already fits", async () => {
    vi.mocked(templatesApi.preview).mockResolvedValue("<html>ok</html>");

    await inFrameOfWidth(900, async () => {
      renderFrame();

      await screen.findByTitle(/template/i);
      expect(
        screen.queryByRole("button", { name: "Show at full size" }),
      ).toBeNull();
    });
  });
});

describe("TemplatePreviewFrame — the UI language is part of the answer", () => {
  beforeEach(() => {
    vi.mocked(templatesApi.preview).mockReset();
  });

  it("asks again when the same layout is reopened in another language", async () => {
    vi.mocked(templatesApi.preview).mockResolvedValue("<html>ok</html>");
    // The app keeps an answer fresh for minutes and a closed dialog's answer
    // in the cache; the suite's client forbids both, which would hide a
    // stale-language preview surviving a reopen.
    const client = new QueryClient();
    client.setDefaultOptions({
      queries: { staleTime: 5 * 60 * 1000, gcTime: 5 * 60 * 1000 },
    });
    const open = () =>
      render(
        <QueryClientProvider client={client}>
          <TemplatePreviewFrame module="warehouse" bodyHtml="<h1>x</h1>" />
        </QueryClientProvider>,
      );

    const first = open();
    await vi.waitFor(() =>
      expect(templatesApi.preview).toHaveBeenCalledTimes(1),
    );
    first.unmount();

    await withLanguage("de", async () => {
      open();
      await vi.waitFor(() =>
        expect(templatesApi.preview).toHaveBeenCalledTimes(2),
      );
    });
  });
});
