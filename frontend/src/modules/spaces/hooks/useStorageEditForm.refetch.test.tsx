import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { QueryWrapper } from "@/test/queryWrapper";
import { useFormGuardStore } from "@/store/formGuardStore";
import type { StorageLocation } from "@/types";
import { useStorageEditForm } from "./useStorageEditForm";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => useFormGuardStore.getState().setDirtyForm(null));

const place = (over: Partial<StorageLocation> = {}): StorageLocation => ({
  id: "s1",
  organization_id: "o1",
  name: "Shelf A",
  description: "Cold",
  created_at: "2026-01-01T00:00:00Z",
  behavior_mode: "STOCK",
  usage: "internal",
  context_schema: [],
  field_definitions: [],
  ...over,
});

const renderForm = () =>
  renderHook(
    ({ storage }) =>
      useStorageEditForm(true, storage, undefined, vi.fn(), vi.fn()),
    { wrapper: QueryWrapper, initialProps: { storage: place() } },
  );

describe("useStorageEditForm — the location refetched under the form", () => {
  it("keeps the typed description and takes the new name", () => {
    const { result, rerender } = renderForm();
    act(() =>
      result.current.setFormData((prev) => ({ ...prev, description: "Warm" })),
    );

    rerender({ storage: place({ name: "Shelf B" }) });

    expect(result.current.formData.description).toBe("Warm");
    expect(result.current.formData.name).toBe("Shelf B");
  });

  it("starts from another location once that one is opened", () => {
    const { result, rerender } = renderForm();
    act(() =>
      result.current.setFormData((prev) => ({ ...prev, description: "Warm" })),
    );

    rerender({ storage: place({ id: "s2", description: "Dry" }) });

    expect(result.current.formData.description).toBe("Dry");
  });

  it("asks before leaving while something is typed, until it is saved", async () => {
    server.use(
      http.put("/api/v1/locations/s1", () => HttpResponse.json(place())),
    );
    const { result } = renderForm();
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();

    act(() =>
      result.current.setFormData((prev) => ({ ...prev, description: "Warm" })),
    );
    expect(useFormGuardStore.getState().dirtyForm).toBe(
      "The location settings",
    );

    act(() => result.current.handleSave());
    await waitFor(() =>
      expect(useFormGuardStore.getState().dirtyForm).toBeNull(),
    );
    expect(result.current.formData.description).toBe("Warm");
  });

  it("does not count a code the server has just stored as a change", () => {
    const { result } = renderForm();

    act(() => result.current.takeStoredCode("LOC-7"));

    expect(result.current.formData.short_code).toBe("LOC-7");
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
  });
});
