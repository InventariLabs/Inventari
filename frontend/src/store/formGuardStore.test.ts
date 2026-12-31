// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFormGuardStore } from "./formGuardStore";

/**
 * The store holds one registration per form and is dirty while any is left;
 * a form clears only its own claim. The label is already localized — the store
 * only carries it.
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

  it("clears only the registration of the form that asks", () => {
    const { setDirtyForm } = useFormGuardStore.getState();
    setDirtyForm("The asset form", null, "page");
    setDirtyForm(null, null, "sheet");
    expect(useFormGuardStore.getState().dirtyForm).toBe("The asset form");
    setDirtyForm(null, null, "page");
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
  });

  it("waits for every form that saves on leaving, and asks if one is left", async () => {
    const { setDirtyForm } = useFormGuardStore.getState();
    const saved = vi.fn(() => Promise.resolve(false));
    const refused = vi.fn(() => Promise.resolve(true));
    setDirtyForm("Count", refused, "count");
    setDirtyForm("Shelf", saved, "shelf");

    await expect(
      useFormGuardStore.getState().settleDirtyForm?.(),
    ).resolves.toBe(true);
    expect(saved).toHaveBeenCalledOnce();
    expect(refused).toHaveBeenCalledOnce();

    setDirtyForm(null, null, "count");
    await expect(
      useFormGuardStore.getState().settleDirtyForm?.(),
    ).resolves.toBe(false);
    setDirtyForm(null, null, "shelf");
  });

  it("asks at once, naming the form no save will clear", () => {
    const { setDirtyForm } = useFormGuardStore.getState();
    setDirtyForm("The order form", null, "order");
    setDirtyForm("Count", () => Promise.resolve(false), "count");

    expect(useFormGuardStore.getState().dirtyForm).toBe("The order form");
    expect(useFormGuardStore.getState().settleDirtyForm).toBeNull();

    setDirtyForm(null, null, "order");
    setDirtyForm(null, null, "count");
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
