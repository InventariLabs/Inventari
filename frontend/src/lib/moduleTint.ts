type Rgb = [number, number, number];

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** WCAG AA for text, asked of an icon so that it reads as well as its label. */
const MIN_CONTRAST = 4.5;
const LIGHT_TINT = 0.32;
const DARK_TINT = 0.24;

export interface ModuleTint {
  backgroundColor: string;
  color: string;
}

/** Reads `rgb(…)`, `rgba(…)` or a token's `20 184 166`; null for anything else or a clear colour. */
function parseRgb(value: string): Rgb | null {
  if (!/^\s*(rgba?\(|\d)/.test(value)) return null;
  const parts = value.match(/[\d.]+/g)?.map(Number) ?? [];
  if (parts.length < 3 || parts[3] === 0) return null;
  return [parts[0], parts[1], parts[2]];
}

const mix = (over: Rgb, under: Rgb, share: number) =>
  over.map((c, i) => c * share + under[i] * (1 - share)) as Rgb;

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const css = (rgb: Rgb) => `rgb(${rgb.map(Math.round).join(", ")})`;

/**
 * The two colours of a module's icon square, from the background class its
 * manifest names. The class is read from the browser, not looked up: a module
 * from outside may name any class, and a profile repaints `primary-*`. A class
 * that paints nothing gives the primary colour. Null when that cannot be read
 * either; the square then keeps its neutral classes.
 */
export function readModuleTint(probe: Element): ModuleTint | null {
  const root = getComputedStyle(document.documentElement);
  const token = (name: string) => parseRgb(root.getPropertyValue(name));
  const base =
    parseRgb(getComputedStyle(probe).backgroundColor) ??
    token("--color-primary-600");
  if (!base) return null;

  const dark = document.documentElement.classList.contains("dark");
  // A dark tint is see-through. The card is the lighter of the surfaces a
  // tile rests on, so an icon that reads there reads on the page too.
  const under = dark ? (token("--surface-card") ?? BLACK) : WHITE;
  const share = dark ? DARK_TINT : LIGHT_TINT;
  const tint = mix(base, under, share);
  const target = dark ? WHITE : BLACK;

  let icon = base;
  for (let step = 1; step <= 50; step++) {
    // Rounded as it is painted: a hair under the limit is under it.
    if (contrast(icon.map(Math.round) as Rgb, tint) >= MIN_CONTRAST) break;
    icon = mix(target, base, step / 50);
  }
  return {
    backgroundColor: dark
      ? `rgba(${base.map(Math.round).join(", ")}, ${DARK_TINT})`
      : css(tint),
    color: css(icon),
  };
}
