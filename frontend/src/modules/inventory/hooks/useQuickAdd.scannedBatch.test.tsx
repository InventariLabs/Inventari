import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { addDays, format } from "date-fns";
import { toast } from "sonner";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { keepsUntil } from "@/module-sdk";
import { useScanStore } from "@/store/scanStore";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import type { LabelAssignRequest } from "@/types";
import type { ScannedBatch } from "../lib/scannedBatch";
import { useQuickAdd } from "./useQuickAdd";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

const GTIN = "9506000134352";
const inDays = (days: number) =>
  format(addDays(new Date(), days), "yyyy-MM-dd");
const LOT_DATE = inDays(200);
const TYPED_DATE = inDays(250);
const PACK_DATE = inDays(300);
const pack: ScannedBatch = {
  expiryDate: PACK_DATE,
  lotName: "AB12",
  lotUnclear: false,
};
const packWithoutDate: ScannedBatch = { ...pack, expiryDate: "" };

/** A category whose own fields leave the expiry date out. */
const tools = {
  id: "cat-tools",
  name: "Tools",
  sort_order: 1,
  field_definitions: [
    { key: "expiry_date", label: "Expiry date", visible: false },
  ],
};

/** The catalogue's card of the scanned product, which keeps 21 days. Held
 * back until `answer` is called, as a slow lookup is. */
function serveSlowCard() {
  let answer = () => {};
  const ready = new Promise<void>((resolve) => {
    answer = resolve;
  });
  server.use(
    http.get("/api/v1/items/product-templates/lookup", async () => {
      await ready;
      return HttpResponse.json({
        product_template_id: "tpl-1",
        name: "Oat milk",
        brand: null,
        barcode: GTIN,
        sku: null,
        uom_id: "3",
        uom_symbol: "pcs",
        uom_name: "Piece",
        image_url: null,
        description: null,
        weight_value: null,
        shelf_life_days: 21,
        frozen_shelf_life_days: null,
        source: "local",
      });
    }),
  );
  return () => answer();
}

/** The refusal of a save whose lot is on record with another date. */
const TWO_DATES = {
  code: "LOT_EXPIRY_CONFLICT",
  message: "Two dates",
  lines: [
    {
      product: "Oat milk",
      lot_name: "AB12",
      known_expiry_date: LOT_DATE,
      expiry_date: PACK_DATE,
    },
  ],
};

/** Accept the save, or refuse it with what `refusals` holds first. */
function serveAssign(refusals: object[] = []) {
  const sent: LabelAssignRequest[] = [];
  server.use(
    http.post("/api/v1/labels/scan/:code/assign", async ({ request }) => {
      sent.push((await request.json()) as LabelAssignRequest);
      const refusal = refusals.shift();
      return refusal
        ? HttpResponse.json({ detail: refusal }, { status: 409 })
        : HttpResponse.json({ id: "item-1", name: "Oat milk", metadata: null });
    }),
  );
  return sent;
}

function openForm(scanned?: ScannedBatch) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onSuccess = vi.fn();
  const view = renderHook(
    (props: { scanned?: ScannedBatch }) =>
      useQuickAdd({ labelCode: GTIN, onSuccess, ...props }),
    {
      initialProps: { scanned },
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          <ModulesProvider>{children}</ModulesProvider>
        </QueryClientProvider>
      ),
    },
  );
  return { ...view, onSuccess };
}

type Form = ReturnType<typeof openForm>["result"];

function fillIn(result: Form) {
  act(() => {
    result.current.handleInputChange("name", "Oat milk");
    result.current.handleInputChange("location_id", "1");
  });
}

const field = (result: Form, key: string) =>
  result.current.fieldDefinitions.find((f) => f.key === key);

describe("useQuickAdd — a pack whose code states its lot and date", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useScanStore.getState().clearLastUsed();
    server.use(
      http.get("*/api/v1/categories", () =>
        HttpResponse.json(onePage([tools])),
      ),
    );
  });

  it("keeps the code's date when the product's card answers later", async () => {
    const answer = serveSlowCard();
    const { result } = openForm(pack);
    fillIn(result);
    expect(result.current.formData.expiry_date).toBe(PACK_DATE);

    answer();

    await waitFor(() =>
      expect(result.current.templateUnit?.productName).toBe("Oat milk"),
    );
    expect(result.current.formData.expiry_date).toBe(PACK_DATE);
    expect(result.current.formData.lot_name).toBe("AB12");
  });

  it("proposes the card's date when the code states only a lot", async () => {
    serveSlowCard()();
    const { result } = openForm(packWithoutDate);
    fillIn(result);

    await waitFor(() =>
      expect(result.current.formData.expiry_date).toBe(keepsUntil(21)),
    );
  });

  it("keeps and shows the code's date and lot under a category that hides the date", async () => {
    const plain = openForm();
    const { result } = openForm(pack);
    for (const form of [plain.result, result]) {
      await waitFor(() => expect(form.current.categories).toHaveLength(1));
      fillIn(form);
      act(() => form.current.handleInputChange("category_id", "cat-tools"));
    }

    expect(field(plain.result, "expiry_date")?.visible).toBe(false);
    expect(field(result, "expiry_date")?.visible).toBe(true);
    expect(field(result, "lot_name")?.visible).toBe(true);
    expect(result.current.formData.expiry_date).toBe(PACK_DATE);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("draws the lot field only for a code with a lot, and says when it could not be read", () => {
    const plain = openForm();
    expect(field(plain.result, "lot_name")).toBeUndefined();

    const read = openForm(pack);
    expect(field(read.result, "lot_name")?.helpKey).toBeUndefined();

    const unclear = openForm({
      expiryDate: PACK_DATE,
      lotName: "",
      lotUnclear: true,
    });
    expect(field(unclear.result, "lot_name")?.helpKey).toBe(
      "items:fields.lotUnclearHint",
    );
    expect(unclear.result.current.formData.lot_name).toBe("");
  });

  it("saves the lot and the date, as the reader left them", async () => {
    const sent = serveAssign();
    const { result, onSuccess } = openForm(pack);
    fillIn(result);
    act(() => result.current.handleInputChange("expiry_date", TYPED_DATE));

    await act(() => result.current.submit());

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      name: "Oat milk",
      lot_name: "AB12",
      expiry_date: TYPED_DATE,
    });
    expect(sent[0].expiry_suggested).toBeUndefined();
  });

  it("says the date was only proposed, so a known lot's own date may stand", async () => {
    serveSlowCard()();
    const sent = serveAssign();
    const { result, onSuccess } = openForm(packWithoutDate);
    fillIn(result);
    await waitFor(() =>
      expect(result.current.formData.expiry_date).toBe(keepsUntil(21)),
    );

    await act(() => result.current.submit());

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(sent[0]).toMatchObject({
      lot_name: "AB12",
      expiry_date: keepsUntil(21),
      expiry_suggested: true,
    });
  });

  it.each([
    ["keeps the lot's date", LOT_DATE, PACK_DATE],
    ["changes it to the pack's", PACK_DATE, LOT_DATE],
  ])(
    "asks which date is right for a known lot, and %s",
    async (_, chosen, rejected) => {
      const sent = serveAssign([TWO_DATES]);
      const { result, onSuccess } = openForm(pack);
      fillIn(result);

      await act(() => result.current.submit());
      await waitFor(() =>
        expect(result.current.lotDateConflict).toMatchObject({
          lotName: "AB12",
          known: LOT_DATE,
          stated: PACK_DATE,
        }),
      );
      expect(toast.error).not.toHaveBeenCalled();
      expect(onSuccess).not.toHaveBeenCalled();

      act(() => result.current.answerLotDate(chosen, rejected));

      await waitFor(() => expect(onSuccess).toHaveBeenCalled());
      expect(result.current.lotDateConflict).toBeNull();
      expect(sent[1]).toMatchObject({
        name: "Oat milk",
        lot_name: "AB12",
        expiry_date: chosen,
        rejected_expiry_date: rejected,
      });
    },
  );

  it("keeps the question open with the reason when the chosen date is not saved", async () => {
    const sent = serveAssign([
      TWO_DATES,
      { code: "TRY_LATER", message: "The server is busy" },
    ]);
    const { result, onSuccess } = openForm(pack);
    fillIn(result);
    await act(() => result.current.submit());
    await waitFor(() => expect(result.current.lotDateConflict).not.toBeNull());

    act(() => result.current.answerLotDate(LOT_DATE, PACK_DATE));

    await waitFor(() => expect(result.current.lotDateRefusal).toBeTruthy());
    expect(result.current.lotDateConflict).toMatchObject({ lotName: "AB12" });
    expect(toast.error).not.toHaveBeenCalled();

    act(() => result.current.answerLotDate(LOT_DATE, PACK_DATE));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(result.current.lotDateConflict).toBeNull();
    expect(sent).toHaveLength(3);
    expect(sent[2]).toEqual(sent[1]);
  });

  it("closes the question when a field of the form is refused, and marks the field", async () => {
    serveAssign([TWO_DATES]);
    const { result } = openForm(pack);
    fillIn(result);
    await act(() => result.current.submit());
    await waitFor(() => expect(result.current.lotDateConflict).not.toBeNull());
    server.use(
      http.post("/api/v1/labels/scan/:code/assign", () =>
        HttpResponse.json(
          { detail: [{ loc: ["body", "name"], msg: "Too long", type: "x" }] },
          { status: 422 },
        ),
      ),
    );

    act(() => result.current.answerLotDate(LOT_DATE, PACK_DATE));

    await waitFor(() => expect(result.current.errors.name).toBe("Too long"));
    expect(result.current.lotDateConflict).toBeNull();
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("leaves the form open and unsaved when the question is dismissed", async () => {
    const sent = serveAssign([TWO_DATES]);
    const { result, onSuccess } = openForm(pack);
    fillIn(result);
    await act(() => result.current.submit());
    await waitFor(() => expect(result.current.lotDateConflict).not.toBeNull());

    act(() => result.current.dismissLotDate());

    expect(result.current.lotDateConflict).toBeNull();
    expect(result.current.formData.lot_name).toBe("AB12");
    expect(sent).toHaveLength(1);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
