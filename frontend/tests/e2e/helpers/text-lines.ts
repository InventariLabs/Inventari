import type { Locator } from "@playwright/test";

/** How many lines the text of an element takes on the screen. */
export async function textLines(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    // Two boxes of one line may differ by a pixel; two lines differ by more.
    const middles = Array.from(range.getClientRects())
      .filter((rect) => rect.width > 0)
      .map((rect) => (rect.top + rect.bottom) / 2)
      .sort((a, b) => a - b);
    return middles.filter(
      (middle, index) => index === 0 || middle - middles[index - 1] > 6,
    ).length;
  });
}
