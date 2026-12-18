import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useDocumentDetailHashOpen } from "./useDocumentDetailHashOpen";

function renderHashOpen(hash: string, type: string) {
  const setEditOpen = vi.fn();
  renderHook(() =>
    useDocumentDetailHashOpen(
      hash,
      { status: "DRAFT", type },
      setEditOpen,
      vi.fn(),
      vi.fn(),
      vi.fn(),
    ),
  );
  return setEditOpen;
}

describe("useDocumentDetailHashOpen on #edit", () => {
  it("opens the edit form for a hand-typed draft", () => {
    expect(renderHashOpen("#edit", "IN")).toHaveBeenCalledWith(true);
  });

  it("does not open the edit form for a correction draft", () => {
    expect(renderHashOpen("#edit", "CORRECTION")).not.toHaveBeenCalled();
  });
});
