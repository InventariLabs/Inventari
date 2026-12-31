// @vitest-environment node
import { describe, expect, it } from "vitest";

import { PUBLIC_PAGES, publicPageAt, publicPagesFrom } from "./publicRoutes";

const page = () => Promise.resolve({ default: () => null });

describe("the addresses served without an account", () => {
  it.each([
    ["/public/attestation/a-token", "equipment"],
    ["/public/example-widgets/", "example_widgets"],
  ])("takes %s from the declaration of %s", (address, module) => {
    expect(publicPageAt(address)?.module).toBe(module);
  });

  it.each([
    "/",
    "/public/attestation",
    "/public/attestation/a-token/more",
    "/public/nothing-declared/a-token",
  ])("leaves %s to the application", (address) => {
    expect(publicPageAt(address)).toBeUndefined();
  });

  it("finds a declaration in every module that has one", () => {
    expect(PUBLIC_PAGES.map((p) => p.module)).toEqual(
      expect.arrayContaining(["equipment", "example_widgets"]),
    );
  });

  it("takes each page of a module that declares several", () => {
    const pages = publicPagesFrom({
      "./modules/shop/public.ts": [
        { path: "/public/shop", titleKey: "shop:list", page },
        { path: "/public/shop/:id", titleKey: "shop:one", page },
        { path: "/shop", titleKey: "shop:mine", page },
      ],
    });

    expect(pages.map((p) => [p.module, p.path])).toEqual([
      ["shop", "/public/shop"],
      ["shop", "/public/shop/:id"],
    ]);
  });

  it("passes over a pattern that would take an address from the application", () => {
    const pages = publicPagesFrom({
      "./modules/greedy/public.ts": {
        path: "/settings/:name",
        titleKey: "title",
        page,
      },
      "./modules/fair/public.ts": {
        path: "/public/fair/:token",
        titleKey: "title",
        page,
      },
    });

    expect(pages.map((p) => p.module)).toEqual(["fair"]);
  });
});
