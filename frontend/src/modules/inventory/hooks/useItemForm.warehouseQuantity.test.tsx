import { renderHook, act, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { QueryWrapper } from "@/test/queryWrapper";
import { server } from "@/test/mocks/server";
import { useFormMemoryStore } from "@/store/formMemoryStore";
import { useItemForm } from "./useItemForm";
import { useQuickAdd } from "./useQuickAdd";

const activeProfile = { seed_profile: null as string | null };
vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => activeProfile,
}));
vi.mock("@/modules/shared/hooks/useShowInventoryValue", () => ({
  useShowInventoryValue: () => true,
}));
vi.mock("sonner", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

function renderItemForm(props: Parameters<typeof useItemForm>[0]) {
  return renderHook(() => useItemForm(props), { wrapper: QueryWrapper });
}

function submitNewProduct(result: { current: ReturnType<typeof useItemForm> }) {
  act(() => {
    result.current.handleInputChange("name", "Cable");
    result.current.handleInputChange("location_id", "loc-1");
  });
  act(() => {
    result.current.submit();
  });
}

function focusOn(module: string | null) {
  server.use(
    http.get("/api/v1/modules/focus", () =>
      HttpResponse.json({
        applied: module !== null,
        focus_module: module,
        enabled_modules: module ? [module] : [],
        diff: null,
      }),
    ),
  );
}

const quantityField = (result: { current: ReturnType<typeof useItemForm> }) =>
  result.current.fieldDefinitions.find((f) => f.key === "quantity");

beforeEach(() => {
  activeProfile.seed_profile = null;
  useFormMemoryStore.getState().clear();
});

describe("useItemForm — a new product's starting quantity follows the workspace", () => {
  it("starts empty in an equipment and warehouse workspace and saves 0", () => {
    activeProfile.seed_profile = "equipment_wms";
    const onSubmit = vi.fn();
    const { result } = renderItemForm({ onSubmit });

    expect(result.current.formData.quantity).toBe("");

    submitNewProduct(result);

    expect(result.current.errors.quantity).toBeUndefined();
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0][0].quantity).toBe(0);
  });

  it("keeps 1 on a home workspace", () => {
    activeProfile.seed_profile = "food_home";
    const onSubmit = vi.fn();
    const { result } = renderItemForm({ onSubmit });

    expect(result.current.formData.quantity).toBe("1");

    submitNewProduct(result);

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0][0].quantity).toBe(1);
  });

  it("starts empty where the one chosen module is the warehouse", async () => {
    // the one-module choice keeps the neutral profile, so the profile id
    // alone cannot say this is a warehouse business.
    activeProfile.seed_profile = "clean_core";
    focusOn("warehouse");
    const onSubmit = vi.fn();
    const { result } = renderItemForm({ onSubmit });

    await waitFor(() => expect(result.current.formData.quantity).toBe(""));
    expect(quantityField(result)?.required).toBe(false);

    submitNewProduct(result);

    expect(result.current.errors.quantity).toBeUndefined();
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0][0].quantity).toBe(0);
  });

  it("clears the home default when the workspace profile arrives after first paint", async () => {
    activeProfile.seed_profile = null;
    const onSubmit = vi.fn();
    const { result, rerender } = renderItemForm({ onSubmit });

    expect(result.current.formData.quantity).toBe("1");

    activeProfile.seed_profile = "equipment_wms";
    rerender();

    await waitFor(() => expect(result.current.formData.quantity).toBe(""));
    expect(result.current.isDirty).toBe(false);

    submitNewProduct(result);
    expect(onSubmit.mock.calls[0][0].quantity).toBe(0);
  });

  it("keeps the quantity of an existing product the warehouse form edits", async () => {
    activeProfile.seed_profile = "equipment_wms";
    const { result } = renderItemForm({
      onSubmit: vi.fn(),
      form: "item_edit",
      initialData: { name: "Existing cable", quantity: "1" },
    });

    await waitFor(() =>
      expect(result.current.formData.name).toBe("Existing cable"),
    );
    expect(result.current.formData.quantity).toBe("1");
  });

  it("still requires the quantity of an existing warehouse product", async () => {
    // Only the new-product form may accept an empty field; an existing
    // record's amount stays required so a blank value cannot wipe its stock.
    activeProfile.seed_profile = "equipment_wms";
    const onSubmit = vi.fn();
    const { result } = renderItemForm({
      onSubmit,
      form: "item_edit",
      initialData: { name: "Existing cable", quantity: "10" },
    });

    await waitFor(() =>
      expect(result.current.formData.name).toBe("Existing cable"),
    );
    expect(quantityField(result)?.required).toBe(true);

    act(() => result.current.handleInputChange("quantity", ""));
    act(() => result.current.submit());

    expect(result.current.errors.quantity).toBeDefined();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("useQuickAdd — the quick-add form follows the same starting quantity", () => {
  function openQuickAdd() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return renderHook(() => useQuickAdd({ onSuccess: vi.fn() }), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          <ModulesProvider>{children}</ModulesProvider>
        </QueryClientProvider>
      ),
    });
  }

  it("starts empty on a warehouse workspace", () => {
    activeProfile.seed_profile = "equipment_wms";
    const { result } = openQuickAdd();
    expect(result.current.formData.quantity).toBe("");
  });

  it("starts at 1 on a home workspace", () => {
    activeProfile.seed_profile = "food_home";
    const { result } = openQuickAdd();
    expect(result.current.formData.quantity).toBe("1");
  });
});
