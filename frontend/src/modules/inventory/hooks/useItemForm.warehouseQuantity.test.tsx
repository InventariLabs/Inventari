import { renderHook, act, waitFor } from "@testing-library/react";
import { addDays, format } from "date-fns";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import {
  ModulesProvider,
  useFocusModuleOptional,
  useModules,
} from "@/contexts/ModulesContext";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { QueryWrapper } from "@/test/queryWrapper";
import { server } from "@/test/mocks/server";
import { useFormMemoryStore } from "@/store/formMemoryStore";
import { useItemForm } from "./useItemForm";
import { useQuickAdd } from "./useQuickAdd";
import { useAuthStore } from "@/store/authStore";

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

// The organization's focus comes from the signed-in shell's module context.
function ShellWrapper({ children }: { children: React.ReactNode }) {
  return (
    <QueryWrapper>
      <ModulesProvider>{children}</ModulesProvider>
    </QueryWrapper>
  );
}

function renderItemForm(props: Parameters<typeof useItemForm>[0]) {
  return renderHook(() => useItemForm(props), { wrapper: ShellWrapper });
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
  useAuthStore.setState({ isAuthenticated: true, isLoading: false });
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

const ownCategory = {
  id: "cat-own",
  name: "Own category",
  is_active: true,
  is_module_owned: false,
  field_definitions: [],
  context_tag: null,
};

const fieldVisible = (
  result: { current: ReturnType<typeof useItemForm> },
  key: string,
) => result.current.fieldDefinitions.find((f) => f.key === key)?.visible;

describe("useItemForm — only the quantity rule follows a focused warehouse", () => {
  // Dates ahead of the clock, as a person would fill them in.
  const inDays = (days: number) =>
    format(addDays(new Date(), days), "yyyy-MM-dd");
  const expiry = inDays(30);
  const freeze = inDays(15);

  it("keeps an own category's dates and weight visible and saves them", async () => {
    // The one-module warehouse keeps the neutral profile: its own categories
    // still carry the food fields a person may fill in.
    activeProfile.seed_profile = "clean_core";
    focusOn("warehouse");
    const onSubmit = vi.fn();
    const { result } = renderItemForm({
      onSubmit,
      categories: [ownCategory],
    });

    await waitFor(() => expect(quantityField(result)?.required).toBe(false));

    act(() => {
      result.current.handleInputChange("name", "Cable");
      result.current.handleInputChange("location_id", "loc-1");
      result.current.handleInputChange("category_id", "cat-own");
    });
    expect(fieldVisible(result, "expiry_date")).toBe(true);
    expect(fieldVisible(result, "freeze_date")).toBe(true);
    expect(fieldVisible(result, "weight")).toBe(true);

    act(() => {
      result.current.handleInputChange("expiry_date", expiry);
      result.current.handleInputChange("freeze_date", freeze);
      result.current.handleInputChange("weight", "2");
    });
    act(() => result.current.submit());

    expect(result.current.errors).toEqual({});
    const payload = onSubmit.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.expiry_date).toBe(expiry);
    expect(payload.freeze_date).toBe(freeze);
    expect(payload.weight_value).toBe(2);
    expect(payload.quantity).toBe(0);
  });

  it("still offers and saves the fields when editing in a focused warehouse", async () => {
    activeProfile.seed_profile = "clean_core";
    focusOn("warehouse");
    const onSubmit = vi.fn();
    const { result } = renderHook(
      () => ({
        form: useItemForm({
          onSubmit,
          form: "item_edit",
          categories: [ownCategory],
          initialData: {
            name: "Existing cable",
            location_id: "loc-1",
            category_id: "cat-own",
            quantity: "3",
            expiry_date: expiry,
            freeze_date: freeze,
            weight: "2",
          },
        }),
        focus: useFocusModuleOptional(),
      }),
      { wrapper: ShellWrapper },
    );

    await waitFor(() => expect(result.current.focus).toBe("warehouse"));
    const definitions = result.current.form.fieldDefinitions;
    const visible = (key: string) =>
      definitions.find((f) => f.key === key)?.visible;
    expect(visible("expiry_date")).toBe(true);
    expect(visible("freeze_date")).toBe(true);
    expect(visible("weight")).toBe(true);

    act(() => result.current.form.submit());

    const payload = onSubmit.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.expiry_date).toBe(expiry);
    expect(payload.freeze_date).toBe(freeze);
    expect(payload.weight_value).toBe(2);
  });

  it("still hides the food fields for an own category under the equipment profile", () => {
    activeProfile.seed_profile = "equipment_wms";
    const { result } = renderItemForm({
      onSubmit: vi.fn(),
      categories: [ownCategory],
    });

    act(() => {
      result.current.handleInputChange("category_id", "cat-own");
    });

    expect(fieldVisible(result, "expiry_date")).toBe(false);
    expect(fieldVisible(result, "freeze_date")).toBe(false);
    expect(fieldVisible(result, "weight")).toBe(false);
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

describe("a member's own warehouse view only hides screens", () => {
  beforeAll(() => {
    moduleRegistry.register({
      name: "warehouse",
      routes: [],
      standalone: {
        coreSections: {
          labels: "renounce",
          scan: "renounce",
          stats: "renounce",
          stock_takes: "renounce",
          archive: "renounce",
        },
      },
    });
  });

  beforeEach(() => {
    activeProfile.seed_profile = "clean_core";
    server.use(
      http.get("/api/v1/modules/my", () =>
        HttpResponse.json(["core", "warehouse"]),
      ),
      http.get("/api/v1/modules/focus/mine", () =>
        HttpResponse.json({ focus_module: "warehouse" }),
      ),
    );
  });

  it("keeps a new product's amount required and prefilled with 1", async () => {
    const onSubmit = vi.fn();
    const { result } = renderHook(
      () => ({ form: useItemForm({ onSubmit }), shell: useModules() }),
      { wrapper: ShellWrapper },
    );
    await waitFor(() =>
      expect(result.current.shell.focusModule).toBe("warehouse"),
    );

    expect(result.current.form.formData.quantity).toBe("1");
    expect(
      result.current.form.fieldDefinitions.find((f) => f.key === "quantity")
        ?.required,
    ).toBe(true);
  });

  it("starts quick add at 1", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { result } = renderHook(
      () => ({
        form: useQuickAdd({ onSuccess: vi.fn() }),
        shell: useModules(),
      }),
      {
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <QueryClientProvider client={queryClient}>
            <ModulesProvider>{children}</ModulesProvider>
          </QueryClientProvider>
        ),
      },
    );
    await waitFor(() =>
      expect(result.current.shell.focusModule).toBe("warehouse"),
    );

    expect(result.current.form.formData.quantity).toBe("1");
  });
});
