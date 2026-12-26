import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { QueryWrapper } from "@/test/queryWrapper";
import { useFormMemoryStore } from "@/store/formMemoryStore";
import { useItemForm } from "./useItemForm";

const activeProfile = { seed_profile: "food_home" };
vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => activeProfile,
}));
// A home shows no stock value.
vi.mock("@/modules/shared/hooks/useShowInventoryValue", () => ({
  useShowInventoryValue: () => false,
}));
vi.mock("sonner", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

/** Adds a product bought as *quantity* of something for *paid*. */
function add(quantity: string, paid: string) {
  const onSubmit = vi.fn();
  const { result } = renderHook(() => useItemForm({ onSubmit }), {
    wrapper: QueryWrapper,
  });
  act(() => {
    result.current.handleInputChange("name", "Eggs");
    result.current.handleInputChange("location_id", "loc-1");
    result.current.handleInputChange("quantity", quantity);
    result.current.handleInputChange("purchase_price", paid);
  });
  act(() => {
    result.current.submit();
  });
  return onSubmit.mock.calls[0][0];
}

beforeEach(() => {
  activeProfile.seed_profile = "food_home";
  useFormMemoryStore.getState().clear();
});

describe("useItemForm — the price of a new product at home", () => {
  it("takes what the whole amount cost and saves a unit's price", () => {
    expect(add("10", "14.90").purchase_price).toBe(1.49);
  });

  it("leaves a business form's price as it was typed", () => {
    activeProfile.seed_profile = "clean_core";

    // Stock value not shown, so the form has no price to send.
    expect(add("10", "14.90").purchase_price).toBeUndefined();
  });
});
