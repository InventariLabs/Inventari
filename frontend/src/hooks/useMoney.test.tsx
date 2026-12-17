import { renderHook, waitFor } from "@testing-library/react";
import { describe, it, expect } from "vitest";

import { useMoney, useUnitCost, useUnitPrice } from "@/hooks/useMoney";
import { QueryWrapper } from "@/test/queryWrapper";

/** Intl separates a currency code from the number with a non-breaking space. */
const plain = (text: string) => text.replace(/\u00a0/g, " ");

describe("useMoney", () => {
  it("writes the amount in the organization's currency without being told", async () => {
    const { result } = renderHook(() => useMoney(), { wrapper: QueryWrapper });

    // Before the organization answers there is no currency to name, and the
    // formatter says so rather than passing a bare number off as an amount.
    expect(plain(result.current(30))).toBe("30.00 ?");

    await waitFor(() => expect(plain(result.current(30))).toBe("PLN 30.00"));
  });

  it("lets an amount that carries its own currency keep it", async () => {
    const { result } = renderHook(() => useMoney(), { wrapper: QueryWrapper });

    await waitFor(() =>
      expect(plain(result.current(30, "EUR"))).toBe("€30.00"),
    );
  });

  it("renders a missing amount as a dash, not as zero", () => {
    const { result } = renderHook(() => useMoney(), { wrapper: QueryWrapper });

    expect(result.current(null)).toBe("—");
  });
});

describe("useUnitPrice and useUnitCost", () => {
  it("keeps a sale price at its typed rate and rounds a unit cost to the currency's places", async () => {
    const { result } = renderHook(
      () => ({ price: useUnitPrice(), cost: useUnitCost() }),
      { wrapper: QueryWrapper },
    );

    await waitFor(() =>
      expect(plain(result.current.price("0.125"))).toBe("PLN 0.125"),
    );
    expect(plain(result.current.cost("0.930983"))).toBe("PLN 0.93");
  });
});
