import type { Locator, Page } from "@playwright/test";
import { expect } from "./measured-expect";

/**
 * The phone the lists are measured on: a small Android, 360x800.
 *
 * A list opened on a phone must show a record, not only its controls, so the
 * first record has to start above the fold: clear of the bottom navigation,
 * with room left to read it.
 */
export const PHONE_WIDTH = 360;
export const PHONE_HEIGHT = 800;
// The bottom navigation covers the lowest ~64 px; a record that starts in the
// last 48 px above it shows its edge and nothing to read.
const BOTTOM_BAR = 64;
const READABLE = 48;
const FIRST_RECORD_MAX_Y = PHONE_HEIGHT - BOTTOM_BAR - READABLE;

/** Fails when the first record of the list at `path` starts below the fold. */
export async function expectFirstRecordAboveFold(
  path: string,
  first: Locator,
): Promise<void> {
  await expect(first).toBeVisible({ timeout: 15000 });
  // The page's own scroll position is zero on arrival; measure from there.
  const box = (await first.boundingBox())!;
  expect(
    box.y,
    `${path}: the first row starts at y=${Math.round(box.y)} of a ${PHONE_HEIGHT} px screen`,
  ).toBeLessThanOrEqual(FIRST_RECORD_MAX_Y);
}

/**
 * Fails when fewer than `count` of the rows are whole on the screen together.
 * The tallest are counted, so that no order of the rows decides the outcome.
 * They are counted from `first`, the list's own first row, where records of
 * others may stand over them.
 */
export async function expectRowsAboveFold(
  page: Page,
  path: string,
  rows: Locator,
  count: number,
  first: Locator = rows.first(),
): Promise<void> {
  // A module with one screen has no bar at the bottom.
  const bars = await page
    .getByRole("navigation")
    .filter({ visible: true })
    .all();
  const height = page.viewportSize()!.height;
  const tops = await Promise.all(
    bars.map(async (bar) => (await bar.boundingBox())!.y),
  );
  const fold = Math.min(height, ...tops.filter((top) => top > height / 2));
  const boxes = await Promise.all(
    (await rows.all()).map(async (row) => (await row.boundingBox())!),
  );
  const tallest = boxes
    .map((box) => box.height)
    .sort((a, b) => b - a)
    .slice(0, count);
  const top = (await first.boundingBox())!.y;
  expect(tallest, `${path}: rows to measure`).toHaveLength(count);
  expect(
    top + tallest.reduce((sum, h) => sum + h, 0),
    `${path}: ${count} rows of ${tallest.join(", ")} px`,
  ).toBeLessThanOrEqual(fold);
}
