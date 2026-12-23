import { screen } from "@testing-library/react";
import { expect, onTestFinished, vi } from "vitest";

const widthIn = (query: string) =>
  Number(/^\(max-width: (\d+)px\)$/.exec(query)?.[1] ?? NaN);

/** Answer "yes" to one media query and "no" to every other. A screen no wider
 *  than one max-width is no wider than a larger one either. The answer lasts
 *  until the test ends. */
function answerOnly(query: string): void {
  const before = vi.mocked(window.matchMedia).getMockImplementation();
  onTestFinished(() => {
    if (before) vi.mocked(window.matchMedia).mockImplementation(before);
  });
  vi.mocked(window.matchMedia).mockImplementation((asked: string) => ({
    matches: asked === query || widthIn(asked) >= widthIn(query),
    media: asked,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

/**
 * Make `useMediaQuery` answer as a phone (or one named width) in a test.
 *
 * The suite's global `matchMedia` mock answers "no" to every query, which is
 * the desktop branch of a max-width question. A component that lays its
 * content out differently at 360–390 px needs the other answer.
 */
export function mockPhoneViewport(query = "(max-width: 767px)"): void {
  answerOnly(query);
}

/**
 * Make `useMediaQuery` answer as a wide screen in a test.
 *
 * A component that asks a min-width question — a picker that opens a popover
 * from `sm:` up — takes its phone branch under the global mock, which answers
 * "no" to everything.
 */
export function mockWideViewport(query = "(min-width: 640px)"): void {
  answerOnly(query);
}

/**
 * The full-screen scanner a phone opens over the page, waited for by its name
 * and checked to stand outside the page it was opened from.
 */
export async function findPhoneScanner(): Promise<HTMLElement> {
  const scanner = await screen.findByRole("dialog", { name: "Scanner" });
  expect(scanner.parentElement).toHaveClass("fixed", "inset-0");
  expect(scanner.querySelector("#qr-reader")).not.toBeNull();
  return scanner;
}
