import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReceiveScanField } from "./ReceiveScanField";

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
});
