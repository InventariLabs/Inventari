import { beforeEach, describe, expect, it } from "vitest";
import { useFormGuardStore } from "./formGuardStore";

/**
 * The store names the form that turned dirty last; a form clears only its own
 * claim. The label is already localized — the store only carries it.
 */
describe("formGuardStore", () => {
  beforeEach(() => {
    useFormGuardStore.getState().setDirtyForm(null);
  });

  it("holds the label of a dirty form", () => {
    useFormGuardStore.getState().setDirtyForm("The asset form");
    expect(useFormGuardStore.getState().dirtyForm).toBe("The asset form");
  });

  it("clears when the form is no longer dirty", () => {
    useFormGuardStore.getState().setDirtyForm("The asset form");
    useFormGuardStore.getState().setDirtyForm(null);
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
  });
});

describe("formGuardStore — a sheet over a page form", () => {
  const set = useFormGuardStore.getState().setDirtyForm;

  it("names the page again once the sheet's work is gone", () => {
    set("The page", null, "page");
    set("The sheet", null, "sheet");
    expect(useFormGuardStore.getState().dirtyForm).toBe("The sheet");
    set(null, null, "sheet");
    expect(useFormGuardStore.getState().dirtyForm).toBe("The page");
    set(null, null, "page");
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
  });

  it("waits for a save only when every dirty form saves by itself", async () => {
    set("The page", () => Promise.resolve(true), "page");
    set("The sheet", () => Promise.resolve(false), "sheet");
    const { settleDirtyForm } = useFormGuardStore.getState();
    await expect(settleDirtyForm?.()).resolves.toBe(true);

    set("The sheet", null, "sheet");
    expect(useFormGuardStore.getState().settleDirtyForm).toBeNull();

    set(null, null, "sheet");
    set(null, null, "page");
  });
});
