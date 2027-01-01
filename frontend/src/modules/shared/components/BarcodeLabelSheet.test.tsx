import userEvent from "@testing-library/user-event";
import { render as renderBare } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryWrapper } from "@/test/queryWrapper";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { useSettingsStore } from "@/store/settingsStore";
import { BarcodeLabelSheet } from "./BarcodeLabelSheet";
import { onePage } from "@/test/mocks/page";
import { fakeClock, passTime, settle } from "@/test/time";
import enLabels from "@/i18n/locales/en/labels.json";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

if (typeof Blob.prototype.text !== "function") {
  Blob.prototype.text = function (this: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(this);
    });
  };
}

describe("BarcodeLabelSheet — shelf labels", () => {
  let queued: Record<string, unknown> | null;

  beforeEach(() => {
    queued = null;
    window.URL.createObjectURL = vi.fn(() => "blob:shelves");
    window.URL.revokeObjectURL = vi.fn();
    server.use(
      http.get("/api/v1/printing/agents", () =>
        HttpResponse.json(
          onePage([
            {
              id: "a-1",
              name: "dock",
              printer_type: "zebra",
              last_seen_at: "2026-10-22T10:00:00Z",
              online: true,
            },
          ]),
        ),
      ),
      http.post(
        "/api/v1/printing/location-labels/png",
        () =>
          new HttpResponse(new Uint8Array([0x89, 0x50]), {
            headers: {
              "Content-Type": "image/png",
              "X-Labels-Without-Code": "1",
            },
          }),
      ),
      http.post("/api/v1/printing/jobs", async ({ request }) => {
        queued = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "job-1" }, { status: 201 });
      }),
    );
  });

  it("sends the shelves to the printer as Code 128, with the QR when asked", async () => {
    const onClose = vi.fn();
    render(
      <BarcodeLabelSheet
        target={{ storageIds: ["s-1", "s-2"] }}
        onClose={onClose}
      />,
    );

    expect(
      await screen.findByAltText("Preview of the location labels"),
    ).toHaveAttribute("src", "blob:shelves");
    expect(
      screen.getByText(/1 of the chosen locations has no code/),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("checkbox", {
        name: "QR beside the bars, for a phone camera",
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Send to printer" }),
    );

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(queued).toMatchObject({
      location_ids: ["s-1", "s-2"],
      bars: true,
      qr: true,
    });
    expect(queued).not.toHaveProperty("details");
  });

  it("counts no label on the button when there is nothing to print", async () => {
    // The one chosen place has no code.
    render(
      <BarcodeLabelSheet target={{ storageIds: ["s-1"] }} onClose={vi.fn()} />,
    );

    expect(
      await screen.findByRole("button", { name: "Download labels" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: /Download 1 label/i }),
    ).not.toBeInTheDocument();
  });

  it("keeps the millimetre unit lower case on the size labels", async () => {
    render(
      <BarcodeLabelSheet target={{ storageIds: ["s-1"] }} onClose={vi.fn()} />,
    );

    await screen.findByAltText("Preview of the location labels");
    const units = screen.getAllByText("(mm)");
    expect(units.length).toBeGreaterThan(0);
    for (const unit of units) {
      expect(unit).toHaveClass("normal-case");
    }
  });

  it("offers to try the preview again after it failed", async () => {
    let calls = 0;
    server.use(
      http.post("/api/v1/printing/location-labels/png", () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ detail: "down" }, { status: 500 })
          : new HttpResponse(new Uint8Array([0x89, 0x50]), {
              headers: { "Content-Type": "image/png" },
            });
      }),
    );
    render(
      <BarcodeLabelSheet target={{ storageIds: ["s-1"] }} onClose={vi.fn()} />,
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The preview could not be rendered.");
    expect(
      screen.getByRole("button", { name: "Download labels" }),
    ).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByAltText("Preview of the location labels"),
    ).toHaveAttribute("src", "blob:shelves");
    expect(
      screen.getByRole("button", { name: /Download 1 label/i }),
    ).toBeEnabled();
  });

  it("keeps its wide default size when a QR label size is remembered", async () => {
    let previewed: Record<string, unknown> | null = null;
    useSettingsStore.setState({
      defaultLabelWidth: 20,
      defaultLabelHeight: 18,
      labelSizeWithDescription: { width: 20, height: 18 },
      labelSizeWithoutDescription: { width: 20, height: 18 },
    });
    server.use(
      http.post("/api/v1/printing/location-labels/png", async ({ request }) => {
        previewed = (await request.json()) as Record<string, unknown>;
        return new HttpResponse(new Uint8Array([0x89, 0x50]), {
          headers: { "Content-Type": "image/png" },
        });
      }),
    );

    render(
      <BarcodeLabelSheet target={{ storageIds: ["s-1"] }} onClose={vi.fn()} />,
    );

    await waitFor(() =>
      expect(previewed).toMatchObject({ width_mm: 50, height_mm: 24 }),
    );
  });
});

describe("BarcodeLabelSheet — product labels", () => {
  const previewWith = (withDetails: number) => {
    window.URL.createObjectURL = vi.fn(() => "blob:products");
    window.URL.revokeObjectURL = vi.fn();
    server.use(
      http.get("/api/v1/printing/agents", () => HttpResponse.json(onePage([]))),
      http.post(
        "/api/v1/printing/product-labels/png",
        () =>
          new HttpResponse(new Uint8Array([0x89, 0x50]), {
            headers: {
              "Content-Type": "image/png",
              "X-Labels-Without-Code": "0",
              "X-Labels-With-Details": String(withDetails),
            },
          }),
      ),
    );
  };
  const detailsBox = () =>
    screen.getByRole("checkbox", { name: "Lot and expiry date" });

  it("does not show the lot option ticked when no product has a lot or an expiry date", async () => {
    previewWith(0);
    render(
      <BarcodeLabelSheet target={{ itemIds: ["i-1"] }} onClose={vi.fn()} />,
    );

    await screen.findByText(/nothing to add/);

    expect(detailsBox()).toBeDisabled();
    expect(detailsBox()).not.toBeChecked();
  });

  it("keeps the lot option ticked when a product has something to print", async () => {
    previewWith(1);
    render(
      <BarcodeLabelSheet target={{ itemIds: ["i-1"] }} onClose={vi.fn()} />,
    );

    await screen.findByAltText(/Preview/);

    expect(detailsBox()).toBeEnabled();
    expect(detailsBox()).toBeChecked();
  });
});

describe("BarcodeLabelSheet — products without a code", () => {
  const sentence =
    "Nothing to print: none of the chosen products has a code. Generate one on the product form";

  beforeEach(() => {
    server.use(
      http.get("/api/v1/printing/agents", () => HttpResponse.json(onePage([]))),
      http.post("/api/v1/printing/product-labels/png", () =>
        HttpResponse.json(
          { detail: { code: "PRODUCT_LABEL_NO_CODE", message: sentence } },
          { status: 400 },
        ),
      ),
    );
  });

  it("leads to the product, where the code is given, instead of another try", async () => {
    const onClose = vi.fn();
    const Address = () => <output>{useLocation().pathname}</output>;
    // The router of `render` reads the stubbed `window.location`.
    renderBare(
      <QueryWrapper>
        <MemoryRouter>
          <BarcodeLabelSheet target={{ itemIds: ["i-1"] }} onClose={onClose} />
          <Address />
        </MemoryRouter>
      </QueryWrapper>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(sentence);
    expect(
      screen.queryByRole("button", { name: "Try again" }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Open the product" }),
    );

    expect(onClose).toHaveBeenCalled();
    expect(screen.getByText("/inventory/items/i-1")).toBeInTheDocument();
  });

  it("names no single product for several of them", async () => {
    render(
      <BarcodeLabelSheet
        target={{ itemIds: ["i-1", "i-2"] }}
        onClose={vi.fn()}
      />,
    );

    const alert = await screen.findByRole("alert");
    expect(within(alert).queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("BarcodeLabelSheet — batch labels", () => {
  let previewed: Record<string, unknown> | null;
  let queued: Record<string, unknown> | null;

  beforeEach(() => {
    previewed = null;
    queued = null;
    window.URL.createObjectURL = vi.fn(() => "blob:batch");
    window.URL.revokeObjectURL = vi.fn();
    server.use(
      http.get("/api/v1/printing/agents", () =>
        HttpResponse.json(
          onePage([
            {
              id: "a-1",
              name: "kitchen",
              printer_type: "brother-p710bt",
              last_seen_at: "2026-11-01T10:00:00Z",
              online: true,
            },
          ]),
        ),
      ),
      http.post("/api/v1/printing/lot-labels/png", async ({ request }) => {
        previewed = (await request.json()) as Record<string, unknown>;
        return new HttpResponse(new Uint8Array([0x89, 0x50]), {
          headers: { "Content-Type": "image/png" },
        });
      }),
      http.post("/api/v1/printing/jobs", async ({ request }) => {
        queued = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "job-1" }, { status: 201 });
      }),
    );
  });

  it("previews one label and sends one per unit the run made", async () => {
    const onClose = vi.fn();
    render(
      <BarcodeLabelSheet
        target={{ lotIds: ["lot-1"] }}
        initialCopies={48}
        title="Jar labels"
        onClose={onClose}
      />,
    );

    expect(await screen.findByAltText("Preview of one label")).toHaveAttribute(
      "src",
      "blob:batch",
    );
    expect(previewed).toMatchObject({ lot_ids: ["lot-1"], copies: 1 });
    expect(screen.getByText("Jar labels")).toBeInTheDocument();
    expect(screen.getByTestId("label-sheet-copies-input")).toHaveValue(48);
    expect(
      screen.queryByRole("checkbox", { name: "Lot and expiry date" }),
    ).toBeNull();
    await userEvent.click(
      await screen.findByRole("button", { name: "Send to printer" }),
    );

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(queued).toMatchObject({ lot_ids: ["lot-1"], copies: 48 });
  });

  it("is titled and described without a word for a batch of stock", async () => {
    render(
      <BarcodeLabelSheet target={{ lotIds: ["lot-1"] }} onClose={vi.fn()} />,
    );

    expect(screen.getByRole("dialog", { name: "Labels" })).toBeInTheDocument();
    expect(
      await screen.findByAltText("Preview of one label"),
    ).toBeInTheDocument();
  });
});

describe("BarcodeLabelSheet — a made product's ingredient list", () => {
  let previewed: Record<string, unknown> | null;
  let queued: Record<string, unknown> | null;

  const serve = (withComposition: string | null) => {
    window.URL.createObjectURL = vi.fn(() => "blob:batch");
    window.URL.revokeObjectURL = vi.fn();
    server.use(
      http.get("/api/v1/printing/agents", () =>
        HttpResponse.json(
          onePage([
            {
              id: "a-1",
              name: "kitchen",
              printer_type: "cups",
              last_seen_at: "2026-11-01T10:00:00Z",
              online: true,
            },
          ]),
        ),
      ),
      http.post("/api/v1/printing/lot-labels/png", async ({ request }) => {
        previewed = (await request.json()) as Record<string, unknown>;
        return new HttpResponse(new Uint8Array([0x89, 0x50]), {
          headers: {
            "Content-Type": "image/png",
            ...(withComposition !== null && {
              "X-Labels-With-Composition": withComposition,
            }),
          },
        });
      }),
      http.post("/api/v1/printing/jobs", async ({ request }) => {
        queued = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "job-1" }, { status: 201 });
      }),
    );
  };
  const listBox = () =>
    screen.queryByRole("checkbox", { name: "Ingredients and allergens" });

  beforeEach(() => {
    previewed = null;
    queued = null;
  });

  it("offers the list for a made product's batch, previews it and sends it", async () => {
    serve("1");
    const onClose = vi.fn();
    render(
      <BarcodeLabelSheet target={{ lotIds: ["lot-1"] }} onClose={onClose} />,
    );

    await screen.findByAltText("Preview of one label");
    expect(previewed).toMatchObject({ composition: false });
    expect(
      screen.getByText(/Computed from the product's BOM; yours to check/),
    ).toBeInTheDocument();

    await userEvent.click(listBox() as HTMLElement);
    await waitFor(() => expect(previewed).toMatchObject({ composition: true }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Send to printer" }),
    );

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(queued).toMatchObject({ lot_ids: ["lot-1"], composition: true });
  });

  it("does not offer a list a product without a recipe does not have", async () => {
    serve("0");
    render(
      <BarcodeLabelSheet target={{ lotIds: ["lot-1"] }} onClose={vi.fn()} />,
    );

    await screen.findByAltText("Preview of one label");
    expect(listBox()).toBeNull();
  });
});

describe("BarcodeLabelSheet — a size typed a digit at a time", () => {
  let asked: Record<string, unknown>[];
  let user: ReturnType<typeof userEvent.setup>;
  // Longer than the preview's own wait, so each value typed is one it had
  // the time to ask for and be answered.
  const pause = async () => {
    await passTime(500);
    await settle();
  };
  const lastAsked = () => asked[asked.length - 1];

  beforeEach(() => {
    fakeClock();
    user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    asked = [];
    window.URL.createObjectURL = vi.fn(() => "blob:shelves");
    window.URL.revokeObjectURL = vi.fn();
    server.use(
      http.get("/api/v1/printing/agents", () => HttpResponse.json(onePage([]))),
      http.post("/api/v1/printing/location-labels/png", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        asked.push(body);
        const taken = (value: unknown, min: number) =>
          value === undefined || (Number(value) >= min && Number(value) <= 300);
        if (!taken(body.width_mm, 10) || !taken(body.height_mm, 5))
          return HttpResponse.json({ detail: "refused" }, { status: 422 });
        return new HttpResponse(new Uint8Array([0x89, 0x50]), {
          headers: { "Content-Type": "image/png", "X-Label-Width": "50" },
        });
      }),
    );
  });

  const openSheet = async () => {
    render(
      <BarcodeLabelSheet target={{ storageIds: ["s-1"] }} onClose={vi.fn()} />,
    );
    await screen.findByAltText("Preview of the location labels");
  };

  it.each([
    { side: "width", typed: "62", range: "10–300 mm", key: "width_mm" },
    { side: "height", typed: "29", range: "5–300 mm", key: "height_mm" },
  ])(
    "asks for no $side the server refuses and shows no refusal",
    async ({ side, typed, range, key }) => {
      await openSheet();
      const field = screen.getByRole("spinbutton", {
        name: new RegExp(side, "i"),
      });
      const before = asked.length;

      await user.clear(field);
      await user.type(field, typed[0]);
      await pause();

      expect(asked).toHaveLength(before);
      expect(screen.queryByRole("alert")).toBeNull();

      await user.type(field, typed[1]);
      await waitFor(() =>
        expect(lastAsked()).toMatchObject({ [key]: Number(typed) }),
      );
      expect(screen.queryByRole("alert")).toBeNull();
      expect(field).toHaveAccessibleDescription(range);
    },
  );

  it("names the range and prints nothing once the field is left on a refused size", async () => {
    await openSheet();
    const width = screen.getByRole("spinbutton", { name: /width/i });

    await user.clear(width);
    await user.type(width, "5");
    await user.tab();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter a number from 10 to 300.",
    );
    expect(
      screen.getByRole("button", { name: /Download 1 label/i }),
    ).toBeDisabled();
  });

  it("leaves a short width out when the tape preset takes over", async () => {
    await openSheet();
    const width = screen.getByRole("spinbutton", { name: /width/i });
    await user.clear(width);
    await user.type(width, "5");

    await user.click(
      screen.getByRole("button", {
        name: `${enLabels.previewModal.preset.tape} 5×18`,
      }),
    );

    await waitFor(() => expect(lastAsked()).toMatchObject({ height_mm: 18 }));
    expect(lastAsked()).toMatchObject({ auto_width: true });
    expect(lastAsked()).not.toHaveProperty("width_mm");
  });
});

describe("BarcodeLabelSheet — 24 mm tape", () => {
  const PNG = new Uint8Array([0x89, 0x50]);
  const tapeWord = enLabels.previewModal.preset.tape;
  let previewed: Record<string, unknown>[];
  let queued: Record<string, unknown> | null;

  beforeEach(() => {
    previewed = [];
    queued = null;
    window.URL.createObjectURL = vi.fn(() => "blob:tape");
    window.URL.revokeObjectURL = vi.fn();
    server.use(
      http.get("/api/v1/printing/agents", () =>
        HttpResponse.json(
          onePage([
            {
              id: "a-1",
              name: "desk",
              printer_type: "brother-p710bt",
              last_seen_at: "2026-11-01T10:00:00Z",
              online: true,
            },
          ]),
        ),
      ),
      http.post("/api/v1/printing/product-labels/png", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        previewed.push(body);
        return new HttpResponse(PNG, {
          headers: {
            "Content-Type": "image/png",
            "X-Labels-Without-Code": "0",
            "X-Labels-With-Details": "0",
            "X-Label-Width": body.auto_width ? "56" : String(body.width_mm),
          },
        });
      }),
      http.post("/api/v1/printing/jobs", async ({ request }) => {
        queued = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "job-1" }, { status: 201 });
      }),
    );
  });

  it("previews the tape at the width the server works out and sends the same size", async () => {
    const onClose = vi.fn();
    render(
      <BarcodeLabelSheet target={{ itemIds: ["i-1"] }} onClose={onClose} />,
    );
    await screen.findByAltText("Preview of the product labels");

    await userEvent.click(
      screen.getByRole("button", { name: `${tapeWord} 50×18` }),
    );
    await waitFor(() =>
      expect(previewed[previewed.length - 1]).toMatchObject({
        item_ids: ["i-1"],
        auto_width: true,
        height_mm: 18,
      }),
    );
    expect(
      await screen.findByRole("button", { name: `${tapeWord} 56×18` }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("spinbutton", { name: /width/i })).toHaveValue(56);
    expect(
      screen.getByText(enLabels.previewModal.tapeWidthNote),
    ).toBeInTheDocument();

    await userEvent.click(
      await screen.findByRole("button", { name: "Send to printer" }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(queued).toMatchObject({
      item_ids: ["i-1"],
      auto_width: true,
      width_mm: 56,
      height_mm: 18,
    });
  });

  it("keeps the other presets explicit sizes", async () => {
    render(
      <BarcodeLabelSheet target={{ itemIds: ["i-1"] }} onClose={vi.fn()} />,
    );
    await screen.findByAltText("Preview of the product labels");

    const large = `${enLabels.previewModal.preset.large} 62×29`;
    await userEvent.click(screen.getByRole("button", { name: large }));
    await waitFor(() =>
      expect(previewed[previewed.length - 1]).toMatchObject({
        width_mm: 62,
        height_mm: 29,
      }),
    );
    expect(previewed[previewed.length - 1]).not.toHaveProperty("auto_width");
  });

  it("leaves the tape preset when a width is typed by hand", async () => {
    render(
      <BarcodeLabelSheet target={{ itemIds: ["i-1"] }} onClose={vi.fn()} />,
    );
    await screen.findByAltText("Preview of the product labels");
    await userEvent.click(
      screen.getByRole("button", { name: `${tapeWord} 50×18` }),
    );
    const width = screen.getByRole("spinbutton", { name: /width/i });
    await waitFor(() => expect(width).toHaveValue(56));

    await userEvent.clear(width);
    await userEvent.type(width, "40");

    await waitFor(() =>
      expect(previewed[previewed.length - 1]).toMatchObject({
        width_mm: 40,
        height_mm: 18,
      }),
    );
    expect(previewed[previewed.length - 1]).not.toHaveProperty("auto_width");
  });

  it("shows the server's refusal when the tape cannot hold the content", async () => {
    server.use(
      http.post("/api/v1/printing/product-labels/png", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        if (body.auto_width) {
          return HttpResponse.json(
            {
              detail: {
                code: "PRODUCT_LABEL_COMPOSITION_DOES_NOT_FIT",
                message:
                  "The ingredient list does not fit a label 56 × 18 mm at the smallest letter the law allows on a package. Choose a larger label size",
              },
            },
            { status: 400 },
          );
        }
        return new HttpResponse(PNG, {
          headers: {
            "Content-Type": "image/png",
            "X-Labels-Without-Code": "0",
            "X-Label-Width": "50",
          },
        });
      }),
    );
    render(
      <BarcodeLabelSheet target={{ itemIds: ["i-1"] }} onClose={vi.fn()} />,
    );
    await screen.findByAltText("Preview of the product labels");

    await userEvent.click(
      screen.getByRole("button", { name: `${tapeWord} 50×18` }),
    );

    expect(
      await screen.findByText(/does not fit a label 56 × 18 mm/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Send to printer" }),
    ).toBeDisabled();
  });
});
