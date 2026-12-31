import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Package } from "lucide-react";
import { ModuleIcon } from "./ModuleIcon";

type Rgba = [number, number, number, number];

const root = document.documentElement;
const CARD: Record<string, string> = { light: "255 255 255", dark: "39 39 42" };
// The classes the shipped modules name, a pale tint and the two extremes.
const COLOURS = {
  "bg-t-teal": "20 184 166",
  "bg-t-violet": "139 92 246",
  "bg-t-gray": "113 113 122",
  "bg-t-orange": "249 115 22",
  "bg-t-emerald": "16 185 129",
  "bg-t-pink": "236 72 153",
  "bg-t-rose": "244 63 94",
  "bg-t-amber": "245 158 11",
  "bg-t-cyan": "8 145 178",
  "bg-t-blue": "59 130 246",
  "bg-t-indigo": "99 102 241",
  "bg-t-pale": "219 234 254",
  "bg-t-black": "0 0 0",
  "bg-t-white": "255 255 255",
};
let sheet: HTMLStyleElement;

beforeEach(() => {
  sheet = document.createElement("style");
  sheet.textContent = Object.entries(COLOURS)
    .map(
      ([name, rgb]) =>
        `.${name} { background-color: rgb(${rgb.replaceAll(" ", ", ")}) }`,
    )
    .join("\n");
  document.head.append(sheet);
  root.style.setProperty("--color-primary-600", "13 148 136");
});

afterEach(() => {
  // Before the page is restored, or the mounted icon would follow it.
  cleanup();
  sheet.remove();
  root.removeAttribute("style");
  root.classList.remove("dark");
});

function setTheme(theme: string) {
  root.classList.toggle("dark", theme === "dark");
  root.style.setProperty("--surface-card", CARD[theme]);
}

function square(color?: string) {
  const { container } = render(
    <ModuleIcon size="tile" color={color}>
      <Package />
    </ModuleIcon>,
  );
  return container.firstElementChild as HTMLElement;
}

const channels = (value: string) => {
  const [r, g, b, a = 1] = (value.match(/[\d.]+/g) ?? []).map(Number);
  return [r, g, b, a] as Rgba;
};

function luminance([r, g, b]: number[]) {
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/** The icon against its tint, laid over the card of the theme. */
function contrastOf(el: HTMLElement, theme: string) {
  const [r, g, b, a] = channels(el.style.backgroundColor);
  const card = channels(CARD[theme]);
  const tint = [r, g, b].map((c, i) => c * a + card[i] * (1 - a));
  const [hi, lo] = [luminance(tint), luminance(channels(el.style.color))].sort(
    (x, y) => y - x,
  );
  return (hi + 0.05) / (lo + 0.05);
}

describe("ModuleIcon", () => {
  it.each(
    ["light", "dark"].flatMap((theme) =>
      Object.keys(COLOURS).map((name) => [theme, name]),
    ),
  )("keeps the icon readable on its tint in %s: %s", (theme, name) => {
    setTheme(theme);
    // A hundredth for the rounding of the painted tint.
    expect(contrastOf(square(name), theme)).toBeGreaterThanOrEqual(4.49);
  });

  it("tints the module's colour instead of filling with it", () => {
    setTheme("light");
    expect(square("bg-t-teal").style.backgroundColor).toBe(
      "rgb(180, 232, 227)",
    );
    cleanup();
    setTheme("dark");
    expect(square("bg-t-teal").style.backgroundColor).toBe(
      "rgba(20, 184, 166, 0.24)",
    );
  });

  it.each([undefined, "bg-no-such-colour"])(
    "takes the primary colour when the module's is %s",
    (color) => {
      setTheme("light");
      const el = square(color);
      expect(el.style.backgroundColor).toBe("rgb(178, 221, 217)");
      expect(contrastOf(el, "light")).toBeGreaterThanOrEqual(4.49);
    },
  );

  it("follows a change of theme while it is on screen", async () => {
    setTheme("light");
    const el = square("bg-t-teal");
    const before = el.style.color;
    await act(async () => setTheme("dark"));
    expect(el.style.color).not.toBe(before);
    expect(contrastOf(el, "dark")).toBeGreaterThanOrEqual(4.49);
  });
});
