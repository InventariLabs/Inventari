/** Who may throw away a draft that is somebody's request. */
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { useCanDeleteDraft } from "./useCanDeleteDraft";

afterEach(signOut);

describe("useCanDeleteDraft", () => {
  it.each([
    ["somebody else asked", "another-user", false],
    ["the reader asked themselves", "current-user", true],
    ["nobody asked", null, true],
  ])("answers a manager when %s", (_case, requestedBy, expected) => {
    signInWith(["warehouse:read", "warehouse:write", "warehouse:manage"]);

    const { result } = renderHook(() => useCanDeleteDraft({ requestedBy }));

    expect(result.current).toBe(expected);
  });
});
