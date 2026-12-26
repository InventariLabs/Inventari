import { afterEach, describe, expect, it } from "vitest";

import { keepIosFromZoomingFields } from "./iosFieldZoom";

const CONTENT = "width=device-width, initial-scale=1.0, viewport-fit=cover";

const contentOn = (userAgent: string, maxTouchPoints: number) => {
  const meta = document.createElement("meta");
  meta.name = "viewport";
  meta.content = CONTENT;
  document.head.append(meta);
  const device = { userAgent, maxTouchPoints } as Navigator;
  keepIosFromZoomingFields(device);
  keepIosFromZoomingFields(device);
  return meta.content;
};

afterEach(() => document.querySelector('meta[name="viewport"]')?.remove());

describe("the zoom an iPhone makes on a focused field", () => {
  it.each([
    ["an iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)", 5],
    ["an iPad", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5],
  ])("is held off on %s, said once", (_, userAgent, touch) => {
    expect(contentOn(userAgent, touch)).toBe(`${CONTENT}, maximum-scale=1`);
  });

  it.each([
    ["Android", "Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140", 5],
    ["a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0],
  ])("leaves the reader's own zoom alone on %s", (_, userAgent, touch) => {
    expect(contentOn(userAgent, touch)).toBe(CONTENT);
  });
});
