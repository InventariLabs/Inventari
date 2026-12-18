import { vi } from "vitest";

/** Answer "yes" to one media query and "no" to every other. */
function answerOnly(query: string): void {
  vi.mocked(window.matchMedia).mockImplementation((asked: string) => ({
    matches: asked === query,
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
 * content out differently at 360–390 px needs the other answer. Restore the
 * original mock after the test.
 */
export function mockPhoneViewport(query = "(max-width: 767px)"): void {
  answerOnly(query);
}

/**
 * Make `useMediaQuery` answer as a wide screen in a test.
 *
 * A component that asks a min-width question — a picker that opens a popover
 * from `sm:` up — takes its phone branch under the global mock, which answers
 * "no" to everything. Restore the original mock after the test.
 */
export function mockWideViewport(query = "(min-width: 640px)"): void {
  answerOnly(query);
}
