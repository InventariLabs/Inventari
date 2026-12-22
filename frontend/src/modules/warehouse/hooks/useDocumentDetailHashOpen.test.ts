import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signInWith } from "@/test/auth";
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
  beforeEach(() => {
    signInWith(["warehouse:read", "warehouse:write"]);
  });

  it("opens the edit form for a hand-typed draft", () => {
    expect(renderHashOpen("#edit", "IN")).toHaveBeenCalledWith(true);
  });

  it("does not open the edit form for a correction draft", () => {
    expect(renderHashOpen("#edit", "CORRECTION")).not.toHaveBeenCalled();
  });
});

describe("useDocumentDetailHashOpen for an account that may not write", () => {
  beforeEach(() => {
    signInWith(["warehouse:read"]);
  });

  it.each([
    ["#edit", "DRAFT", "IN"],
    ["#receive", "CONFIRMED", "IN"],
    ["#pick", "CONFIRMED", "OUT"],
    ["#execute", "CONFIRMED", "IN"],
  ])("opens nothing for %s", (hash, status, type) => {
    const open = vi.fn();

    renderHook(() =>
      useDocumentDetailHashOpen(hash, { status, type }, open, open, open, open),
    );

    expect(open).not.toHaveBeenCalled();
  });
});
