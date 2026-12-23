import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { addDays, format } from "date-fns";
import { toast } from "sonner";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { signInWith, signOut } from "@/test/auth";
import { server } from "@/test/mocks/server";
import { useScanStore } from "@/store/scanStore";
import type { LabelScanView } from "@/types";
import { formatDate } from "@/utils/formatters";
import ScanPage from "./ScanPage";

const camera = vi.hoisted(() => ({
  read: null as ((code: string) => void) | null,
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

vi.mock("@/hooks/useScanCamera", () => ({
  useTorchAvailable: () => false,
  useScanCamera: (options: { onCodeScanned: (code: string) => void }) => {
    camera.read = options.onCodeScanned;
    return {
      scannerError: null,
      isCameraActive: true,
      isTorchOn: false,
      setIsCameraActive: vi.fn(),
      restartCamera: vi.fn(),
      resumeCamera: vi.fn(),
      pauseCamera: () => Promise.resolve(),
      toggleTorch: vi.fn(),
    };
  },
}));

const GTIN = "9506000134352";
const PACK_DAY = addDays(new Date(), 300);
const NEXT_DAY = addDays(new Date(), 200);
const PACK_DATE = format(PACK_DAY, "yyyy-MM-dd");
const NEXT_DATE = format(NEXT_DAY, "yyyy-MM-dd");
const PACK = `https://id.gs1.org/01/09506000134352/10/AB12?17=${format(PACK_DAY, "yyMMdd")}`;

const newProduct: LabelScanView = {
  status: "unassigned",
  label_code: GTIN,
  message_key: "scan:result.newProduct",
  message_params: {},
  action: "show_quick_add",
};

const template = { name: "Oat milk", barcode: GTIN };

const stocked: LabelScanView = {
  ...newProduct,
  status: "product_stock",
  message_key: "scan:result.product",
  message_params: { product: "Oat milk" },
  action: "show_stock_actions",
  stock_summary: {
    total_quantity: 1,
    unit: "pcs",
    template,
    items: [
      { id: "item-1", expiry_date: null, location: "Pantry", quantity: 1 },
    ],
  },
};

const notInStock: LabelScanView = {
  ...stocked,
  message_key: "scan:result.notInStock",
  action: "show_quick_add",
  stock_summary: { total_quantity: 0, unit: "", template, items: [] },
};

const foundInHistory: LabelScanView = {
  ...notInStock,
  message_key: "scan:result.foundInHistory",
};

const batch = { expiry_date: PACK_DATE, lot_name: "AB12" };

type Answer = LabelScanView | Response | Promise<Response>;

/** Serve the scan of each code; a code left out is one nothing recognized. */
function serveScans(answers: Record<string, Answer>) {
  server.use(
    http.get("/api/v1/labels/scan/*", async ({ request }) => {
      const url = new URL(request.url);
      const code = decodeURIComponent(
        url.pathname.replace("/api/v1/labels/scan/", ""),
      );
      const answer = await answers[code];
      if (answer instanceof Response) return answer;
      return answer
        ? HttpResponse.json(answer)
        : HttpResponse.json(
            {
              detail: {
                code: "SCAN_UNRECOGNIZED",
                message: "Nothing matches",
                product_code: null,
              },
            },
            { status: 404 },
          );
    }),
  );
}

function renderPage() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ModulesProvider>
        <MemoryRouter>
          <ScanPage />
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
}

/** The camera reads a code; the page's answer to it comes in its own time. */
const scan = (code: string) => act(async () => void camera.read?.(code));

const expiry = () => screen.findByLabelText(/^Expiry date/);
const lot = () => screen.queryByLabelText(/^Batch/);

/** Radix and the page both animate; the form is what the reader fills in. */
async function expectForm(date: string, lotName: string | null) {
  const field = await expiry();
  await waitFor(() =>
    expect(field).toHaveTextContent(date ? formatDate(date) : "No date"),
  );
  if (lotName === null) expect(lot()).toBeNull();
  else expect(lot()).toHaveValue(lotName);
}

/**
 * What a supplier's code says beside its product, from the scan's answer to
 * the form's fields, with the real form and the real stock sheet. A date lost
 * on the way is typed from the pack by hand; one left from the pack before is
 * saved with goods it is not true of.
 */
describe("ScanPage — the lot and date on a supplier's code", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signInWith(["items:read", "items:write"]);
    useScanStore.getState().setStorageContext(null);
    useScanStore.getState().clearLastUsed();
  });

  afterEach(() => signOut());

  it.each([
    ["a product nobody has", newProduct],
    ["a product found in the history", foundInHistory],
  ])("start the form for %s", async (_, answer) => {
    serveScans({ [PACK]: { ...answer, ...batch } });
    renderPage();

    await scan(PACK);

    await expectForm(PACK_DATE, "AB12");
  });

  it.each([
    ["no shelf holds", notInStock],
    ["is in stock", stocked],
  ])(
    "are named on the sheet of a product that %s, and start the form behind Add",
    async (_, answer) => {
      serveScans({ [PACK]: { ...answer, ...batch } });
      const user = userEvent.setup();
      renderPage();

      await scan(PACK);

      expect(
        await screen.findByText(
          `Scanned pack: Batch AB12, expiry date ${formatDate(PACK_DATE)}`,
        ),
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Add to location" }));
      await expectForm(PACK_DATE, "AB12");
    },
  );

  it("leave the form as it always was when the code states none", async () => {
    serveScans({ [GTIN]: newProduct });
    renderPage();

    await scan(GTIN);

    await expectForm("", null);
  });

  it("leave the lot to the reader when the code does not show where it ends", async () => {
    serveScans({
      [PACK]: { ...newProduct, expiry_date: PACK_DATE, lot_unclear: true },
    });
    renderPage();

    await scan(PACK);

    await expectForm(PACK_DATE, "");
    expect(
      screen.getByText(/does not show where the batch number ends/),
    ).toBeInTheDocument();
  });

  it("stay on the sheet after a pack is added to a record on it", async () => {
    // The sheet reads the product again by its own code, which says no lot.
    const two: LabelScanView = {
      ...stocked,
      stock_summary: {
        total_quantity: 2,
        unit: "pcs",
        template,
        items: [
          { id: "item-1", expiry_date: null, location: "Garage", quantity: 2 },
        ],
      },
    };
    serveScans({ [PACK]: { ...stocked, ...batch }, [GTIN]: two });
    server.use(
      http.patch("/api/v1/items/item-1/add", () =>
        HttpResponse.json({ id: "item-1" }),
      ),
    );
    const user = userEvent.setup();
    renderPage();

    await scan(PACK);
    await user.click(
      await screen.findByRole("button", { name: /^Add 1 .*Pantry/ }),
    );

    expect(await screen.findByText("Garage")).toBeInTheDocument();
    expect(screen.getByText(/^Scanned pack: Batch AB12/)).toBeInTheDocument();
  });

  it("are not offered for a carton, whose code no product carries", async () => {
    serveScans({});
    renderPage();

    await scan(PACK.replace("/01/09506000134352", "/01/19506000134359"));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add/i })).toBeNull();
    expect(screen.queryByLabelText(/^Expiry date/)).toBeNull();
  });

  describe("with the form open", () => {
    const NEXT = `https://id.gs1.org/01/09506000134352/10/LOT-7?15=${format(NEXT_DAY, "yyMMdd")}`;

    async function openForm(answers: Record<string, Answer>) {
      serveScans({ [PACK]: { ...newProduct, ...batch }, ...answers });
      const user = userEvent.setup();
      renderPage();
      await scan(PACK);
      await expectForm(PACK_DATE, "AB12");
      await user.type(screen.getByLabelText(/^Product name/i), "Oat milk");
      return user;
    }

    it("take the next pack's own, over what was typed", async () => {
      const user = await openForm({
        [NEXT]: { ...newProduct, expiry_date: NEXT_DATE, lot_name: "LOT-7" },
      });
      const typed = lot();
      if (!typed) throw new Error("the form has no lot field");
      await user.type(typed, "X");

      await scan(NEXT);

      await expectForm(NEXT_DATE, "LOT-7");
      expect(screen.getByLabelText(/^Product name/i)).toHaveValue("Oat milk");
    });

    it("are emptied by a pack that states none", async () => {
      await openForm({ [GTIN]: newProduct });

      await scan(GTIN);

      await expectForm("", null);
      expect(screen.getByLabelText(/^Product name/i)).toHaveValue("Oat milk");
    });

    it("start a new form for another product", async () => {
      await openForm({
        "5901234123457": { ...newProduct, label_code: "5901234123457" },
      });

      await scan("5901234123457");

      await waitFor(() =>
        expect(screen.getByLabelText(/^Product name/i)).toHaveValue(""),
      );
      await expectForm("", null);
    });

    it.each<[string, Answer | undefined, string]>([
      [
        "a location",
        {
          ...newProduct,
          status: "storage_context",
          label_code: "A-01",
          message_key: "scan:result.storageContext",
          action: "set_storage_context",
          location: { id: "loc-1", name: "Pantry", icon: "", type_code: "" },
        },
        "That is a location: Pantry",
      ],
      ["a code nothing recognizes", undefined, ""],
    ])("stay when the next code is %s", async (_, answer, said) => {
      await openForm(answer ? { "A-01": answer } : {});

      await scan("A-01");

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          said || expect.any(String),
          expect.objectContaining({
            description: "The form was left as it was.",
          }),
        ),
      );
      await expectForm(PACK_DATE, "AB12");
      expect(screen.getByLabelText(/^Product name/i)).toHaveValue("Oat milk");
    });

    it("are the last pack's when an earlier answer comes late", async () => {
      let late: (answer: Response) => void = () => {};
      await openForm({
        SLOW: new Promise<Response>((resolve) => {
          late = resolve;
        }),
        [NEXT]: { ...newProduct, expiry_date: NEXT_DATE, lot_name: "LOT-7" },
      });

      await scan("SLOW");
      await scan(NEXT);
      await expectForm(NEXT_DATE, "LOT-7");
      await act(async () =>
        late(HttpResponse.json({ ...newProduct, expiry_date: PACK_DATE })),
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

      await expectForm(NEXT_DATE, "LOT-7");
    });

    it("do not open a form again once it was closed", async () => {
      let late: (answer: Response) => void = () => {};
      const user = await openForm({
        SLOW: new Promise<Response>((resolve) => {
          late = resolve;
        }),
      });

      await scan("SLOW");
      const dialog = screen.getByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: /cancel/i }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await act(async () => late(HttpResponse.json(newProduct)));
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });
});
