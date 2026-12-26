import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Sheet } from "@/components/ui/Sheet";
import { scanWithHardwareScanner } from "@/test/scanner";
import { settle } from "@/test/time";
import { ReceiveScanField } from "./ReceiveScanField";

const lookup = vi.hoisted(() => vi.fn(async () => []));

vi.mock("@/modules/warehouse/api/documents_products", () => ({
  documentsProductsApi: { productSearch: lookup, readGs1: vi.fn() },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/useCanWrite", () => ({ useCanWrite: () => false }));
vi.mock("@/modules/warehouse/hooks/useProductSearch", async () => {
  const { useState } = await import("react");
  return {
    useProductSearch: () => {
      const [query, setQuery] = useState("");
      return {
        query,
        setQuery,
        results: [],
        isLoading: true,
        error: null,
        search: vi.fn(),
        selectResult: vi.fn(),
        clearSearch: () => setQuery(""),
      };
    },
  };
});

afterEach(() => vi.restoreAllMocks());

describe("ReceiveScanField", () => {
  it("places the list against where the field ends up after an animation", () => {
    let fieldTop = 460;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(20, fieldTop, 300, 40),
    );
    render(
      <ReceiveScanField
        disabled={false}
        onSelect={vi.fn()}
        onCarton={vi.fn()}
      />,
    );
    const field = screen.getByRole("combobox");
    fireEvent.change(field, { target: { value: "flour" } });
    const list = screen.getByRole("group");
    expect(list.style.top).toBe("504px");

    fieldTop = 100;
    fireEvent.animationEnd(field);

    expect(list.style.top).toBe("144px");
  });

  it.each([
    ["nothing", null, 1],
    [
      "a question",
      <ConfirmDialog
        key="question"
        open
        title="Sure?"
        message="Sure?"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
      0,
    ],
    [
      "a sheet",
      <Sheet key="sheet" open onClose={vi.fn()}>
        Rows
      </Sheet>,
      0,
    ],
  ])(
    "looks a reader's code up only with nothing over the page: %s",
    async (_over, layer, lookups) => {
      lookup.mockClear();
      render(
        <>
          <ReceiveScanField
            disabled={false}
            onSelect={vi.fn()}
            onCarton={vi.fn()}
            hearsScanner
          />
          {layer}
        </>,
      );

      scanWithHardwareScanner("4001234567890", document.body);
      await settle();

      expect(lookup).toHaveBeenCalledTimes(lookups);
    },
  );
});
