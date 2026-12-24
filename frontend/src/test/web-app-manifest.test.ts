import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

/**
 * The browser installs what the document and the manifest declare.
 *
 * The manifest has no type checker and the icons are binaries no other gate
 * reads, so the link, the iOS meta tags, each icon's declared size and the
 * mark drawn inside it are pinned here: a manifest that names an icon the
 * build does not ship, or one that carries no artwork, leaves the installed
 * app without its own icon and DevTools reporting an installability error.
 */
const publicDir = resolve(__dirname, "../../public");
const indexHtml = readFileSync(resolve(__dirname, "../../index.html"), "utf8");
const document = new DOMParser().parseFromString(indexHtml, "text/html");

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface WebAppManifest {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: ManifestIcon[];
}

const manifest = JSON.parse(
  readFileSync(resolve(publicDir, "manifest.webmanifest"), "utf8"),
) as WebAppManifest;

const THEME_COLOUR = [0x14, 0xb8, 0xa6] as const;

type Rgb = readonly [number, number, number];

interface DecodedPng {
  width: number;
  height: number;
  /** One RGB triple per pixel, left to right and top to bottom. */
  pixels: Rgb[];
}

/**
 * Reads an 8-bit, non-interlaced PNG. The icons are flat artwork, so the
 * colour type is RGB, RGBA or a palette and every filter is the usual five.
 */
function decodePng(src: string): DecodedPng {
  const bytes = readFileSync(resolve(publicDir, `.${src}`));
  expect(bytes.subarray(1, 4).toString("ascii")).toBe("PNG");
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const bitDepth = bytes[24];
  const colourType = bytes[25];
  const interlace = bytes[28];
  expect({ bitDepth, interlace }).toEqual({ bitDepth: 8, interlace: 0 });
  expect([2, 3, 6]).toContain(colourType);
  const channels = colourType === 6 ? 4 : colourType === 3 ? 1 : 3;

  const compressed: Buffer[] = [];
  let palette: Rgb[] = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString("ascii");
    if (type === "IDAT") {
      compressed.push(bytes.subarray(offset + 8, offset + 8 + length));
    } else if (type === "PLTE") {
      const entries = bytes.subarray(offset + 8, offset + 8 + length);
      palette = [];
      for (let entry = 0; entry < entries.length; entry += 3) {
        palette.push([entries[entry], entries[entry + 1], entries[entry + 2]]);
      }
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(compressed));

  const stride = width * channels;
  const pixels: Rgb[] = [];
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const filter = raw[start];
    const line = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? line[i - channels] : 0;
      const up = previous[i];
      const upLeft = i >= channels ? previous[i - channels] : 0;
      if (filter === 1) {
        line[i] = (line[i] + left) & 0xff;
      } else if (filter === 2) {
        line[i] = (line[i] + up) & 0xff;
      } else if (filter === 3) {
        line[i] = (line[i] + ((left + up) >> 1)) & 0xff;
      } else if (filter === 4) {
        const estimate = left + up - upLeft;
        const [pa, pb, pc] = [
          Math.abs(estimate - left),
          Math.abs(estimate - up),
          Math.abs(estimate - upLeft),
        ];
        const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        line[i] = (line[i] + predictor) & 0xff;
      } else if (filter !== 0) {
        throw new Error(`unknown PNG filter ${filter}`);
      }
    }
    for (let x = 0; x < width; x++) {
      const index = x * channels;
      pixels.push(
        colourType === 3
          ? palette[line[index]]
          : [line[index], line[index + 1], line[index + 2]],
      );
    }
    previous = line;
  }
  return { width, height, pixels };
}

function isThemeColour([r, g, b]: Rgb): boolean {
  return (
    Math.abs(r - THEME_COLOUR[0]) +
      Math.abs(g - THEME_COLOUR[1]) +
      Math.abs(b - THEME_COLOUR[2]) <=
    60
  );
}

interface InkSummary {
  /** Share of the canvas painted with something other than the background. */
  share: number;
  /** Where the mark reaches, as a fraction of the icon's width or height. */
  bounds: Record<"left" | "top" | "right" | "bottom", number>;
  /** The farthest painted pixel from the centre, as a fraction of the width. */
  reach: number;
}

function measureInk({ width, height, pixels }: DecodedPng): InkSummary {
  let painted = 0;
  let [left, top, right, bottom] = [width, height, -1, -1];
  let reach = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (isThemeColour(pixels[y * width + x])) {
        continue;
      }
      painted += 1;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
      reach = Math.max(
        reach,
        Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) / width,
      );
    }
  }
  return {
    share: painted / (width * height),
    bounds: {
      left: left / width,
      top: top / height,
      right: right / width,
      bottom: bottom / height,
    },
    reach,
  };
}

function icon(sizes: string, purpose: string): ManifestIcon {
  const found = manifest.icons.find(
    (candidate) =>
      candidate.sizes === sizes &&
      (candidate.purpose ?? "any").split(" ").includes(purpose),
  );
  expect(found, `an icon ${sizes} for purpose ${purpose}`).toBeDefined();
  return found!;
}

const icon192 = icon("192x192", "any");
const icon512 = icon("512x512", "any");
const maskable = icon("512x512", "maskable");

describe("the web app manifest and the document that points at it", () => {
  it("links the manifest and asks iOS for a standalone home-screen app", () => {
    expect(
      document.querySelector('link[rel="manifest"]')?.getAttribute("href"),
    ).toBe("/manifest.webmanifest");
    expect(
      document
        .querySelector('meta[name="apple-mobile-web-app-capable"]')
        ?.getAttribute("content"),
    ).toBe("yes");
    expect(
      document
        .querySelector('meta[name="mobile-web-app-capable"]')
        ?.getAttribute("content"),
    ).toBe("yes");
    expect(
      document
        .querySelector('meta[name="apple-mobile-web-app-title"]')
        ?.getAttribute("content"),
    ).toBe("Inventari");
  });

  it("describes an app that opens in its own window at the site root", () => {
    expect(manifest).toMatchObject({
      name: "Inventari",
      short_name: "Inventari",
      start_url: "/",
      scope: "/",
      display: "standalone",
    });
    expect(manifest.theme_color).toBe("#ffffff");
    expect(manifest.background_color).toBe("#ffffff");
    expect(
      document
        .querySelector('meta[name="theme-color"][media*="light"]')
        ?.getAttribute("content"),
    ).toBe(manifest.theme_color);
  });

  it("ships the 192, 512 and maskable icons it declares", () => {
    for (const candidate of [icon192, icon512, maskable]) {
      expect(candidate.type).toBe("image/png");
    }
    expect(decodePng(icon192.src)).toMatchObject({ width: 192, height: 192 });
    expect(decodePng(icon512.src)).toMatchObject({ width: 512, height: 512 });
    expect(decodePng(maskable.src)).toMatchObject({ width: 512, height: 512 });
    // A maskable icon is masked to the platform's shape; it is its own file so
    // the mask never cuts the regular icon's artwork.
    expect(maskable.src).not.toBe(icon512.src);
  });

  it("draws the mark from the apple-touch artwork in the regular icons", () => {
    // The mark a home-screen install shows is the one in apple-touch-icon.png;
    // an icon that is a bare background square installs without one.
    const artwork = measureInk(decodePng("/apple-touch-icon.png"));
    expect(artwork.share).toBeGreaterThan(0.1);
    for (const candidate of [icon192, icon512]) {
      const ink = measureInk(decodePng(candidate.src));
      expect(
        Math.abs(ink.share - artwork.share),
        `${candidate.src} carries the artwork's mark`,
      ).toBeLessThan(0.03);
      for (const edge of ["left", "top", "right", "bottom"] as const) {
        expect(
          Math.abs(ink.bounds[edge] - artwork.bounds[edge]),
          `${candidate.src}'s mark sits where the artwork's does (${edge})`,
        ).toBeLessThan(0.03);
      }
    }
  });

  it("keeps the maskable icon's mark inside the platform's safe zone", () => {
    const ink = measureInk(decodePng(maskable.src));
    expect(ink.share).toBeGreaterThan(0.05);
    // Android crops a maskable icon to its inner circle, 40% of the width from
    // the centre; a mark that reaches past it loses its edge to the mask.
    expect(ink.reach).toBeLessThanOrEqual(0.4);
  });
});
