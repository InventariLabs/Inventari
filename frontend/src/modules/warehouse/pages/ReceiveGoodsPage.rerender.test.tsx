/**
 * A receipt can carry many rows, so typing into one must not redraw the rest.
 *
 * The row's product cell stands in as the counter: it is drawn once for every
 * time its row is.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen } from "@/test/utils";
import * as modulesCtx from "@/contexts/ModulesContext";
import { serveLocations } from "@/test/serveLocations";
import { settle } from "@/test/time";
import ReceiveGoodsPage from "./ReceiveGoodsPage";

const drawn = vi.hoisted(() => new Map<string, number>());

vi.mock("@/modules/warehouse/components/receive/ReceiveLineProduct", () => ({
  ReceiveLineProduct: ({ line }: { line: { name: string } }) => {
    drawn.set(line.name, (drawn.get(line.name) ?? 0) + 1);
    return null;
  },
}));

vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => true,
  useCanManage: () => true,
}));

vi.mock("@/hooks/useModulePageHeader", () => ({
  useModulePageHeader: () => ({ setHeader: vi.fn() }),
}));

vi.mock("@/hooks/usePartnerPicker", () => ({
  usePartnerPicker: () => ({
    options: [{ id: "partner-1", name: "Hurtownia Kowalski" }],
    selectedType: "SUPPLIER",
    setSearch: vi.fn(),
    loading: false,
    error: null,
    retry: vi.fn(),
    selectedOffered: true,
  }),
}));

vi.mock("@/components/ui/SearchableCombobox", () => ({
  SearchableCombobox: ({
    label,
    value,
    options,
    onChange,
  }: {
    label?: string;
    value: string;
    options: Array<{ id: string; name: string }>;
    onChange: (id: string) => void;
  }) => (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="" />
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.name}
        </option>
      ))}
    </select>
  ),
}));

const line = (id: string, name: string) => ({
  poId: "po-1",
  poNumber: "PO/2026/002",
  poCurrency: "PLN",
  poLineId: id,
  productTemplateId: `tpl-${id}`,
  name,
  outstanding: "40",
  ordered: "40",
  uomId: "uom-1",
  uomSymbol: "pcs",
  unitPrice: "6.20",
  taxRate: "23",
});

vi.mock("@/hooks/useOpenPurchaseOrders", () => {
  const order = {
    id: "po-1",
    number: "PO/2026/002",
    currency: "PLN",
    lines: [] as ReturnType<typeof line>[],
  };
  const answer = (orders: (typeof order)[]) => ({
    orders,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  });
  const none = answer([]);
  let one: ReturnType<typeof answer> | null = null;
  return {
    useOpenPurchaseOrders: (partnerId: string | null) => {
      if (!partnerId) return none;
      one ??= answer([
        {
          ...order,
          lines: [line("rice", "Jasmine Rice"), line("sugar", "Cane Sugar")],
        },
      ]);
      return one;
    },
    useOrderSupplier: () => ({
      partnerId: null,
      isLoading: false,
      error: null,
    }),
    useOrderOpenReceipts: () => ({
      receipts: [],
      error: null,
      isError: false,
      refetch: vi.fn(),
    }),
    useConfirmDraftPurchaseOrder: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useDraftConfirmRefused: () => false,
  };
});

vi.mock("@/modules/warehouse/hooks/useDocumentProfile", () => ({
  useDocumentProfile: () => ({
    data: { value_tracking_enabled: false, tax_handling: "NONE" },
  }),
}));

vi.mock("@/modules/warehouse/hooks/useShowDocumentValue", () => ({
  useShowDocumentValue: () => false,
}));

// One answer object for every render, as the query cache gives: a plan made
// anew each time would redraw every row by itself.
vi.mock("@/modules/warehouse/hooks/useReceiptPlan", () => {
  const plan = { plansByKey: new Map(), isFetching: false, error: null };
  return { useReceiptPlan: () => plan };
});

describe("ReceiveGoodsPage, drawing its rows", () => {
  beforeEach(() => {
    serveLocations([{ id: "loc-1", name: "Main Warehouse" }]);
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["warehouse", "partners"],
      isModuleEnabled: () => true,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
  });

  it("redraws only the row a count is typed into", async () => {
    const user = userEvent.setup();
    render(<ReceiveGoodsPage />);
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    const count = await screen.findByLabelText(
      "How many arrived: Jasmine Rice",
    );
    await settle();
    await user.click(count);
    drawn.clear();

    await user.type(count, "12");

    expect(drawn.get("Jasmine Rice")).toBeGreaterThan(0);
    expect(drawn.get("Cane Sugar")).toBeUndefined();
  });
});
