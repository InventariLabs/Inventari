import React from "react";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { server } from "@/test/mocks/server";
import { useStorageEditForm } from "./useStorageEditForm";
import { makeStorageSummary } from "@/test/factories/storage";
import type { StorageLocation, StorageLocationSummary } from "@/types";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const confirmMock = vi.hoisted(() => vi.fn().mockResolvedValue(false));

vi.mock("@/hooks/useConfirm", () => ({
  useConfirm: () => ({ confirm: confirmMock, confirmDialogProps: {} }),
}));

const storage = {
  id: "s1",
  user_id: "u1",
  location_type_id: null,
  parent_id: null,
  name: "Cold Storage",
  description: null,
  location_details: null,
  settings: null,
  created_at: "2026-01-01T00:00:00Z",
  context_schema: [],
  behavior_mode: "STOCK",
  field_definitions: [],
  context_tag: null,
} as unknown as StorageLocation;

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider
    client={
      new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      })
    }
  >
    <BrowserRouter>{children}</BrowserRouter>
  </QueryClientProvider>
);

const renderForm = (rows: StorageLocationSummary[]) =>
  renderHook(
    () =>
      useStorageEditForm(
        true,
        storage,
        rows.find((row) => row.id === storage.id),
        vi.fn(),
        vi.fn(),
      ),
    { wrapper },
  );

const askedMessage = () => {
  expect(confirmMock).toHaveBeenCalled();
  const options = confirmMock.mock.calls[0][0] as { message: string };
  return options.message;
};

/**
 * Deleting a location lifts its direct children one level. Records standing
 * in the place block the delete instead of moving anywhere, so the question
 * only names the children — never a record it would promise to move.
 */
describe("the delete question names what the tree loses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("names the child locations and how many of them this list does not show", async () => {
    const { result } = renderForm([
      makeStorageSummary({
        id: "s1",
        name: "Cold Storage",
        direct_children_count: 2,
        listed_children_count: 1,
        items_count: 1,
        total_subtree_items_count: 4,
      }),
    ]);

    await act(async () => {
      await result.current.handleDelete();
    });

    const message = askedMessage();
    expect(message).toContain("Cold Storage");
    expect(message).toContain(
      "2 child locations move up a level. 1 of them is not shown on this list.",
    );
    expect(message).not.toContain("record");
  });

  it("never says a top-level place's record moves to a parent", async () => {
    const { result } = renderForm([
      makeStorageSummary({
        id: "s1",
        name: "Cold Storage",
        parent_id: null,
        items_count: 1,
        total_subtree_items_count: 1,
      }),
    ]);

    await act(async () => {
      await result.current.handleDelete();
    });

    const message = askedMessage();
    expect(message).toContain("Cold Storage");
    expect(message).not.toContain("record");
    expect(message).not.toContain("up a level");
  });

  it("adds nothing when the list shows every child that moves", async () => {
    const { result } = renderForm([
      makeStorageSummary({
        id: "s1",
        name: "Cold Storage",
        direct_children_count: 2,
        listed_children_count: 2,
      }),
    ]);

    await act(async () => {
      await result.current.handleDelete();
    });

    expect(askedMessage()).not.toContain("not shown");
  });

  it("keeps the singular form for the one child", async () => {
    const { result } = renderForm([
      makeStorageSummary({
        id: "s1",
        name: "Cold Storage",
        direct_children_count: 1,
        listed_children_count: 1,
      }),
    ]);

    await act(async () => {
      await result.current.handleDelete();
    });

    const message = askedMessage();
    expect(message).toContain("1 child location moves up a level");
    expect(message).not.toContain("record");
  });

  it("says nothing about a tree with nothing under it", async () => {
    const { result } = renderForm([
      makeStorageSummary({ id: "s1", name: "Cold Storage" }),
    ]);

    await act(async () => {
      await result.current.handleDelete();
    });

    const message = askedMessage();
    expect(message).not.toContain("up a level");
  });

  it("invents no number when the caller handed over no row for it", async () => {
    // `?? 0` bridges a missing row by omitting the sentence; a number the
    // server never counted would be worse than either silence or a refusal.
    const { result } = renderForm([]);

    await act(async () => {
      await result.current.handleDelete();
    });

    const message = askedMessage();

    expect(message).not.toContain("child location");
    expect(message).not.toContain("record");
  });
});

describe("a delete the server fails", () => {
  it("says only that the location was not deleted", async () => {
    confirmMock.mockResolvedValueOnce(true);
    server.use(
      http.delete("*/locations/:id", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );
    const { result } = renderForm([]);

    await act(async () => {
      await result.current.handleDelete();
    });

    // A fault of the server's names no cause: products need not be why.
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("The location was not deleted."),
    );
  });
});
