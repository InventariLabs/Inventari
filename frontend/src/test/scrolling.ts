import { onTestFinished, vi } from "vitest";

/**
 * The elements asked to scroll into view, in order. jsdom has no layout, so the
 * asking is all a test can see of it.
 */
export function watchScrolling(): Element[] {
  const asked: Element[] = [];
  const before = window.HTMLElement.prototype.scrollIntoView;
  window.HTMLElement.prototype.scrollIntoView = vi.fn(function (this: Element) {
    asked.push(this);
  });
  onTestFinished(() => {
    window.HTMLElement.prototype.scrollIntoView = before;
  });
  return asked;
}
