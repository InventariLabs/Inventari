import { expect as baseExpect, type Expect } from "@playwright/test";
import type { Page } from "@playwright/test";

import { withDialogMeasurement } from "./form-rows";

/**
 * Playwright's async matchers, the ones whose call waits on the page. Their
 * clock must not pay for measuring a dialog the form-row check is looking at.
 */
const ASYNC_MATCHERS = new Set([
  "toBeAttached",
  "toBeChecked",
  "toBeDisabled",
  "toBeEditable",
  "toBeEmpty",
  "toBeEnabled",
  "toBeFocused",
  "toBeHidden",
  "toBeInViewport",
  "toBeOK",
  "toBeVisible",
  "toContainClass",
  "toContainText",
  "toHaveAccessibleDescription",
  "toHaveAccessibleErrorMessage",
  "toHaveAccessibleName",
  "toHaveAttribute",
  "toHaveClass",
  "toHaveCount",
  "toHaveCSS",
  "toHaveId",
  "toHaveJSProperty",
  "toHaveRole",
  "toHaveScreenshot",
  "toHaveText",
  "toHaveTitle",
  "toHaveURL",
  "toHaveValue",
  "toHaveValues",
  "toMatchAriaSnapshot",
  "toPass",
]);

/** The page an expectation is about, when it names one. */
function pageOf(actual: unknown): Page | undefined {
  if (
    (typeof actual !== "object" && typeof actual !== "function") ||
    actual === null
  ) {
    return undefined;
  }
  const candidate = actual as {
    page?: () => unknown;
    locator?: unknown;
    goto?: unknown;
  };
  if (typeof candidate.page === "function") {
    const page = candidate.page();
    if (page && typeof page === "object") return page as Page;
  }
  if (
    typeof candidate.locator === "function" &&
    typeof candidate.goto === "function"
  ) {
    return actual as Page;
  }
  return undefined;
}

/** Wrap a matcher object so page-bound async matchers measure dialogs first. */
function wrapMatchers<T extends object>(matchers: T, actual: unknown): T {
  return new Proxy(matchers, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (prop === "not" || prop === "resolves" || prop === "rejects") {
        return value && typeof value === "object"
          ? wrapMatchers(value as object, actual)
          : value;
      }
      if (
        typeof prop !== "string" ||
        typeof value !== "function" ||
        !ASYNC_MATCHERS.has(prop)
      ) {
        return value;
      }
      const matcher = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => {
        const page = pageOf(actual);
        if (!page) return matcher(...args);
        return withDialogMeasurement(page, () => matcher(...args));
      };
    },
  });
}

function wrapExpect(expectFn: Expect): Expect {
  const wrapped = new Proxy(expectFn, {
    apply(target, _thisArg, args: unknown[]) {
      const result = Reflect.apply(target, target, args) as object;
      return wrapMatchers(result, args[0]);
    },
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (prop === "soft") return wrapExpect(value as Expect);
      if (prop === "configure" && typeof value === "function") {
        return (configuration: {
          message?: string;
          timeout?: number;
          soft?: boolean;
        }) =>
          wrapExpect(
            (value as (config: typeof configuration) => Expect).call(
              target,
              configuration,
            ),
          );
      }
      if (prop === "extend" && typeof value === "function") {
        return (matchers: Record<string, unknown>) =>
          wrapExpect(
            (value as (m: typeof matchers) => Expect).call(target, matchers),
          );
      }
      if (prop === "poll" && typeof value === "function") {
        return (...args: unknown[]) => {
          const result = (value as (...a: unknown[]) => object).apply(
            target,
            args,
          );
          return wrapMatchers(result, undefined);
        };
      }
      return value;
    },
  });
  return wrapped as Expect;
}

export const expect: Expect = wrapExpect(baseExpect);
