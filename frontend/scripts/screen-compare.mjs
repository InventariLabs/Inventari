/**
 * What the screen comparison does with what it has photographed and read: where
 * two pictures differ, which module an address belongs to, and which windows of
 * the application no visit opens.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { inflateSync } from "node:zlib";

/**
 * The pixels of a PNG as a screenshot writes it: 8 bits a channel, RGB or RGBA,
 * not interlaced.
 */
export function decodePng(file) {
  const parts = [];
  let width, height, channels;
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at);
    const type = file.toString("latin1", at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const [depth, color, , , interlace] = body.subarray(8);
      channels = { 2: 3, 6: 4 }[color];
      if (depth !== 8 || !channels || interlace) {
        throw new Error("not an 8-bit, non-interlaced RGB or RGBA picture");
      }
    }
    if (type === "IDAT") parts.push(body);
    at += length + 12;
  }
  const packed = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = packed[y * (stride + 1)];
    const row = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const out = y * stride + x;
      const left = x >= channels ? data[out - channels] : 0;
      const up = y > 0 ? data[out - stride] : 0;
      const upLeft = x >= channels && y > 0 ? data[out - stride - channels] : 0;
      data[out] = packed[row + x] + predicted(filter, left, up, upLeft);
    }
  }
  return { width, height, channels, data };
}

/** What a PNG row filter adds back to a byte. */
function predicted(filter, left, up, upLeft) {
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return (left + up) >> 1;
  if (filter !== 4) return 0;
  const guess = left + up - upLeft;
  const toLeft = Math.abs(guess - left);
  const toUp = Math.abs(guess - up);
  const toUpLeft = Math.abs(guess - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

/** Changes closer than this many pixels are one area. */
const REACH = 8;

/** Whether two boxes `[left, top, right, bottom]` are within reach. */
const near = (a, b) =>
  a[0] <= b[2] + REACH &&
  b[0] <= a[2] + REACH &&
  a[1] <= b[3] + REACH &&
  b[1] <= a[3] + REACH;

const union = (a, b) => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
];

/** Join boxes until no two are within reach of each other. */
function joined(boxes) {
  const result = [];
  for (let box of boxes) {
    for (let i = 0; i < result.length; i++) {
      if (!near(result[i], box)) continue;
      box = union(box, result.splice(i, 1)[0]);
      // The grown box may now reach one already passed.
      i = -1;
    }
    result.push(box);
  }
  return result;
}

/** The stretches of pixels of row `y` that differ, as boxes one pixel high. */
function changesInRow(before, after, y, width) {
  const boxes = [];
  const at = (picture, x) => (y * picture.width + x) * picture.channels;
  for (let x = 0; x < width; x++) {
    const a = at(before, x);
    const b = at(after, x);
    if (
      before.data[a] === after.data[b] &&
      before.data[a + 1] === after.data[b + 1] &&
      before.data[a + 2] === after.data[b + 2]
    ) {
      continue;
    }
    const last = boxes.at(-1);
    if (last && x - last[2] <= REACH) last[2] = x + 1;
    else boxes.push([x, y, x + 1, y + 1]);
  }
  return boxes;
}

/**
 * Where two decoded pictures differ, as `[x, y, width, height]`, top to bottom.
 * What only one of them covers, when their sizes differ, is changed too.
 */
export function changedAreas(before, after) {
  const width = Math.min(before.width, after.width);
  const height = Math.min(before.height, after.height);
  const widest = Math.max(before.width, after.width);
  const tallest = Math.max(before.height, after.height);
  let done = [];
  let open = [];
  for (let y = 0; y < height; y++) {
    const found = changesInRow(before, after, y, width);
    if (found.length === 0) continue;
    // A box this far above can grow no more.
    done = done.concat(open.filter((box) => box[3] + REACH < y));
    open = joined([...open.filter((box) => box[3] + REACH >= y), ...found]);
  }
  const boxes = [...done, ...open];
  if (widest > width) boxes.push([width, 0, widest, tallest]);
  if (tallest > height) boxes.push([0, height, widest, tallest]);
  return joined(boxes)
    .sort((a, b) => a[1] - b[1] || a[0] - b[0])
    .map(([left, top, right, bottom]) => [
      left,
      top,
      right - left,
      bottom - top,
    ]);
}

const shape = (path) => path.replace(/:\w+/g, ":");

/** An address with the screen it opens; a menu entry has only the address. */
const ROUTE = /path:\s*"(\/[^"]*)"[^{}]*?\b(?:component|page):/g;

/** Each module's routes under `src/modules`, by the shape of their address. */
export function moduleRoutes(src) {
  const routes = new Map();
  const modules = join(src, "modules");
  for (const name of readdirSync(modules)) {
    for (const file of ["module.ts", "public.ts"]) {
      let text;
      try {
        text = readFileSync(join(modules, name, file), "utf8");
      } catch {
        continue;
      }
      for (const [, path] of text.matchAll(ROUTE)) {
        routes.set(shape(path), name);
      }
    }
  }
  return routes;
}

/** The module whose route `path` is; `core` for a screen no module declares. */
export const moduleOf = (path, routes) =>
  routes.get(shape(path.split(/[#?]/)[0])) ?? "core";

const WINDOW =
  /<(Sheet|Dialog|ModalShell|DockedPanel|ConfirmDialog)(?=[\s>])|role="(?:alert)?dialog"/g;
const COMPONENT =
  /^(?:export\s+)?(?:default\s+)?(?:function|const)\s+([A-Z][a-z]\w*)/gm;

/** The module whose folder holds a source file; `core` outside `src/modules`. */
export const homeOf = (file) => /^modules\/([^/]+)/.exec(file)?.[1] ?? "core";

/** The source files of the application, without tests and shared primitives. */
export function sourcesOf(src) {
  return readdirSync(src, { recursive: true })
    .filter(
      (file) =>
        file.endsWith(".tsx") &&
        !/(^|\/)(__tests__|test)\/|\.test\.|^components\/ui\//.test(file),
    )
    .sort()
    .map((file) => ({
      file: relative(src, join(src, file)),
      text: readFileSync(join(src, file), "utf8"),
    }));
}

/**
 * The windows and panels the sources draw, by the component that draws them: a
 * `window`, or a `confirmation` that asks before a step.
 */
export function windowsOf(sources) {
  const windows = new Map();
  for (const { file, text } of sources) {
    const components = [...text.matchAll(COMPONENT)];
    for (const match of text.matchAll(WINDOW)) {
      const name =
        components.findLast((found) => found.index < match.index)?.[1] ??
        file.replace(/^.*\/|\.tsx$/g, "");
      const kind = match[1] === "ConfirmDialog" ? "confirmation" : "window";
      const module = homeOf(file);
      windows.set(`${file} ${name} ${kind}`, { file, module, name, kind });
    }
  }
  return [...windows.values()];
}

/** How an entry's `shows` names a window. */
export const windowName = ({ module, name }) => `${module}/${name}`;

/**
 * The windows no entry of `dialogs` opens. An entry's `shows` names the
 * components it draws as `module/Name`: of each, the window, or the
 * confirmation where the component draws nothing else.
 */
export function unopenedWindows(windows, dialogs) {
  const shown = new Set(dialogs.flatMap((dialog) => dialog.shows));
  const drawsWindow = new Set(
    windows.filter((w) => w.kind === "window").map(windowName),
  );
  return windows.filter(
    (w) =>
      !shown.has(windowName(w)) ||
      (w.kind === "confirmation" && drawsWindow.has(windowName(w))),
  );
}

/** One line a module, naming its windows and panels nothing opens. */
export function unopenedReport(unopened) {
  const modules = new Map();
  for (const { module, name, kind } of unopened) {
    const label = kind === "confirmation" ? `${name} (confirmation)` : name;
    modules.set(module, [...(modules.get(module) ?? []), label]);
  }
  return [...modules]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([module, names]) => `  ${module}: ${names.join(", ")}`);
}
