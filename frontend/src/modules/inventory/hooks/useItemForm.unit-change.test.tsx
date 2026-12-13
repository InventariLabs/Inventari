import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import { useItemForm } from "./useItemForm";

vi.mock("sonner", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const client = new QueryClient();
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={client}>
    <ModulesProvider>{children}</ModulesProvider>
  </QueryClientProvider>
);

/** The form, with the unit catalogue loaded and 1 kg typed. */
async function formHoldingOneKilogram() {
  const { result } = renderHook(
    () => ({
      form: useItemForm({ categories: [], onSubmit: vi.fn() }),
      units: useUoms(),
    }),
    { wrapper },
  );
  await waitFor(() => expect(result.current.units.data).toBeDefined());
  act(() => result.current.form.handleInputChange("uom_id", "2"));
  act(() => result.current.form.handleInputChange("quantity", "1"));
  vi.mocked(toast.info).mockClear();
  return result;
}

describe("useItemForm — changing the unit of a typed quantity", () => {
  beforeEach(() => {
    vi.mocked(toast.info).mockClear();
  });

  it("says what the quantity was converted to", async () => {
    const result = await formHoldingOneKilogram();

    act(() => result.current.form.handleInputChange("uom_id", "1"));

    expect(result.current.form.formData.quantity).toBe("1000");
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringMatching(/1 kg = 1.?000 g/),
      { id: "quantity-converted" },
    );
  });

  it("says nothing when the unit stays", async () => {
    const result = await formHoldingOneKilogram();

    act(() => result.current.form.handleInputChange("uom_id", "2"));

    expect(toast.info).not.toHaveBeenCalled();
  });
});
