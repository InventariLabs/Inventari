import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import RecipeSettingsPage from "./RecipeSettingsPage";

vi.mock("./IngredientDefaultsPage", () => ({
  default: () => <div>ingredient defaults</div>,
}));
vi.mock("./UnitConversionsPage", () => ({
  default: () => <div>unit conversions</div>,
}));
vi.mock("./AlwaysAtHomePage", () => ({
  default: () => <div>always at home</div>,
}));

const renderPage = () =>
  render(
    <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
      <RecipeSettingsPage />
    </PageHeaderContext.Provider>,
  );

const trackOf = () => screen.getByRole("tablist").parentElement as HTMLElement;

describe("RecipeSettingsPage", () => {
  it("keeps its tabs on one scrollable line instead of wrapping the strip", () => {
    renderPage();

    const list = screen.getByRole("tablist");
    const track = trackOf();
    expect(list).not.toHaveClass("flex-wrap");
    expect(track).toHaveClass("overflow-x-auto");
    expect(track).not.toHaveClass("flex-wrap");
  });
});

/**
 * jsdom lays nothing out, so the measurements the strip's scroller reads are
 * given here; the fade is then read back from the mask it writes on the track.
 */
describe("RecipeSettingsPage — the fade at an edge that still has tabs behind it", () => {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  const saved = new Map<string, PropertyDescriptor | undefined>();

  function stubLayout(clientWidth: number, scrollWidth: number) {
    for (const [name, value] of [
      ["clientWidth", clientWidth],
      ["scrollWidth", scrollWidth],
    ] as const) {
      saved.set(name, Object.getOwnPropertyDescriptor(proto, name));
      Object.defineProperty(proto, name, { configurable: true, value });
    }
  }

  function scrollTo(track: HTMLElement, scrollLeft: number) {
    Object.defineProperty(track, "scrollLeft", {
      configurable: true,
      value: scrollLeft,
    });
    act(() => {
      fireEvent.scroll(track);
    });
  }

  afterEach(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(proto, name, descriptor);
      else delete proto[name];
    }
    saved.clear();
  });

  it("fades the right edge while the third tab sits beyond the strip", () => {
    stubLayout(360, 469);
    renderPage();

    const track = trackOf();
    expect(track.style.maskImage).toContain("#000 0,");
    expect(track.style.maskImage).toContain("transparent 100%");
  });

  it("drops the right fade once the strip is scrolled to its end", () => {
    stubLayout(360, 469);
    renderPage();

    const track = trackOf();
    scrollTo(track, 109);

    expect(track.style.maskImage).toContain("transparent 0, #000 1.5rem");
    expect(track.style.maskImage).not.toContain("transparent 100%");
  });

  it("puts no fade on a strip where all three tabs fit", () => {
    stubLayout(480, 469);
    renderPage();

    expect(trackOf().style.maskImage).toBe("");
  });
});
