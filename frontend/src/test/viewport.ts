import { vi } from "vitest";

/**
 * Make `useMediaQuery` answer as a phone (or one named width) in a test.
 *
 * The suite's global `matchMedia` mock answers "no" to every query, which is
 * the desktop branch. A component that lays its content out differently at
 * 360–390 px needs the other answer. Restore the original mock after the test.
 */
export function mockPhoneViewport(query = "(max-width: 767px)"): void {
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
