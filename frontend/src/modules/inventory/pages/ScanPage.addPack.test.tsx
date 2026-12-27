import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { addDays, format } from "date-fns";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { signInWith, signOut } from "@/test/auth";
import { buildItem } from "@/test/factories/item";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { serveLocations } from "@/test/serveLocations";
import { useScanStore } from "@/store/scanStore";
import type { LabelScanView, ScannedTemplate } from "@/types";
import { keepsUntil } from "@/utils/shelfLife";
import ScanPage from "./ScanPage";

const camera = vi.hoisted(() => ({
  read: null as ((code: string) => void) | null,
  resume: vi.fn(),
}));
const profile = vi.hoisted(() => ({ home: true }));

vi.mock("@/hooks/useIsHomeProfile", () => ({
  useIsHomeProfile: () => profile.home,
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
      resumeCamera: camera.resume,
      pauseCamera: () => Promise.resolve(),
      toggleTorch: vi.fn(),
    };
  },
}));

const CODE = "5900512320359";
const PACK_DATE = format(addDays(new Date(), 200), "yyyy-MM-dd");

const milk: ScannedTemplate = {
  id: "tpl-1",
  name: "Milk",
  brand: "Dairy Co",
  uom_id: "piece",
  category_id: "cat-1",
  location_id: "fridge",
  shelf_life_days: 14,
};

function scanOf(
  product: ScannedTemplate,
  overrides: Partial<LabelScanView> = {},
  quantity = 2,
): LabelScanView {
  return {
    status: "product_stock",
    label_code: CODE,
    message_key: "scan:result.product",
    message_params: { product: product.name },
    action: "show_stock_actions",
    stock_summary: {
      total_quantity: quantity,
      unit: "pcs",
      template: product,
      items: [
        { id: "item-1", expiry_date: null, location: "Fridge", quantity },
      ],
    },
    ...overrides,
  };
}

let created: Record<string, unknown>[] = [];

/** Reads the product's barcode with the camera; its stock window opens. */
async function scan(answer: LabelScanView) {
  server.use(
    http.get("/api/v1/labels/scan/*", () => HttpResponse.json(answer)),
  );
  render(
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
  await act(async () => void camera.read?.(CODE));
  return screen.findByRole("dialog", { name: "Milk" });
}

async function openAddPack(answer: LabelScanView) {
  const user = userEvent.setup();
  const stock = await scan(answer);
  await user.click(within(stock).getByRole("button", { name: "Add pack" }));
  const form = await screen.findByRole("dialog", { name: "Add pack: Milk" });
  return { user, form };
}

const save = (form: HTMLElement) =>
  within(form).getByRole("button", { name: "Add pack" });

describe("ScanPage — another pack of a product a home already has", () => {
  beforeEach(() => {
    created = [];
    profile.home = true;
    camera.resume.mockClear();
    signInWith(["items:read", "items:write", "locations:read"]);
    useScanStore.getState().setStorageContext(null);
    serveLocations([
      { id: "fridge", name: "Fridge" },
      { id: "cellar", name: "Cellar" },
      { id: "attic", name: "Attic", settings: { archived: true } },
    ]);
    server.use(
      http.get("/api/v1/uoms/categories", () =>
        HttpResponse.json(
          onePage([
            {
              id: "units",
              name: "Unit",
              uoms: [
                { id: "piece", name: "Piece", symbol: "pcs", rounding: "1" },
              ],
            },
            {
              id: "weight",
              name: "Weight",
              uoms: [
                {
                  id: "kilo",
                  name: "Kilogram",
                  symbol: "kg",
                  rounding: "0.001",
                },
              ],
            },
          ]),
        ),
      ),
      http.post("/api/v1/items", async ({ request }) => {
        created.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(buildItem(), { status: 201 });
      }),
    );
  });

  afterEach(() => signOut());

  it("asks for the date with one piece filled in, saves beside the others and returns to the camera", async () => {
    const { user, form } = await openAddPack(scanOf(milk));

    expect(
      within(form).getByRole("spinbutton", { name: /^Amount/ }),
    ).toHaveValue(1);
    expect(within(form).getByLabelText(/^Best before/)).toHaveFocus();
    await user.click(save(form));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({
      name: "Milk",
      brand: "Dairy Co",
      template_id: "tpl-1",
      category_id: "cat-1",
      location_id: "fridge",
      quantity: 1,
      uom_id: "piece",
      expiry_date: keepsUntil(14),
    });
    await waitFor(() => expect(camera.resume).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes back to the stock window when the form is closed", async () => {
    const { user, form } = await openAddPack(scanOf(milk));

    await user.click(within(form).getByRole("button", { name: "Close" }));

    expect(screen.getByRole("dialog", { name: "Milk" })).toBeInTheDocument();
    expect(camera.resume).not.toHaveBeenCalled();
    expect(created).toHaveLength(0);
  });

  it("leaves the amount to the reader for what is weighed", async () => {
    const { form } = await openAddPack(scanOf({ ...milk, uom_id: "kilo" }));

    const amount = within(form).getByRole("spinbutton", { name: /^Amount/ });
    expect(amount).toHaveValue(null);
    expect(amount).toHaveFocus();
  });

  it("starts on the date the scanned code states", async () => {
    const { user, form } = await openAddPack(
      scanOf(milk, { expiry_date: PACK_DATE }),
    );
    await user.click(save(form));

    await waitFor(() =>
      expect(created[0]).toMatchObject({ expiry_date: PACK_DATE }),
    );
  });

  it("puts the pack in the place chosen for scanning", async () => {
    useScanStore.getState().setStorageContext({
      id: "cellar",
      name: "Cellar",
      icon: "",
      type_code: "",
    });
    const { user, form } = await openAddPack(scanOf(milk));
    await user.click(save(form));

    await waitFor(() =>
      expect(created[0]).toMatchObject({ location_id: "cellar" }),
    );
  });

  it("puts a product used up back where it last stood", async () => {
    const { user, form } = await openAddPack(
      scanOf(
        { ...milk, location_id: null, metadata: { emptied_from: "cellar" } },
        {},
        0,
      ),
    );
    await user.click(save(form));

    await waitFor(() =>
      expect(created[0]).toMatchObject({ location_id: "cellar" }),
    );
  });

  it.each([
    ["nothing names one", null],
    ["the last one is archived", "attic"],
  ])("asks for a place when %s", async (_, locationId) => {
    const { form } = await openAddPack(
      scanOf({ ...milk, location_id: locationId }),
    );

    expect(
      within(form).getByRole("combobox", { name: /^Goes to/ }),
    ).toBeInTheDocument();
    expect(save(form)).toBeDisabled();
  });

  it.each([
    ["the code names a batch", scanOf(milk, { lot_name: "AB12" })],
    [
      "the product was never kept here",
      scanOf(milk, { message_key: "scan:result.notInStock" }, 0),
    ],
  ])("opens the whole form when %s", async (_, answer) => {
    const user = userEvent.setup();
    const stock = await scan(answer);

    await user.click(
      within(stock).getByRole("button", { name: "Add to location" }),
    );

    expect(await screen.findByLabelText(/^Name/)).toHaveValue("Milk");
  });

  it("keeps the whole form for a business", async () => {
    profile.home = false;
    const stock = await scan(scanOf(milk));

    expect(
      within(stock).queryByRole("button", { name: "Add pack" }),
    ).toBeNull();
    expect(
      within(stock).getByRole("button", { name: "Add to location" }),
    ).toBeInTheDocument();
  });
});
