/**
 * The URL is an input the reader can change without remounting the list.
 *
 * A row of the product list links to `?location_id=…` on the route it already
 * sits on. React Router swaps the search string and unmounts nothing, so a
 * filter read only in a `useState` initialiser never saw the new value: the
 * link registered as a click and the list came back unchanged, which is
 * indistinguishable from a dead link. Opening the very same address in a new
 * tab filtered correctly, which is what kept the bug hidden.
 */
import { act } from "@testing-library/react";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { useFilteredList } from "./useFilteredList";

const DEFS = {
  storageFilter: { default: "", urlKey: "location_id" },
  categoryFilter: { default: "", urlKey: "category_id" },
  expiringFilter: { default: false, urlKey: "filter", urlValue: "expiring" },
  expiredFilter: { default: false, urlKey: "filter", urlValue: "expired" },
  unnamed: { default: "" },
  order: { default: "newest", narrows: false },
} as const;

/** The hook under test, plus the navigate a row link would call. */
function useSubject() {
  return {
    list: useFilteredList(DEFS),
    navigate: useNavigate(),
  };
}

const wrapperFor = (initial: string) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <MemoryRouter initialEntries={[initial]}>{children}</MemoryRouter>;
  };

describe("useFilteredList — filters answer to the URL after mount", () => {
  it("reads a param that was there on arrival", () => {
    const { result } = renderHook(useSubject, {
      wrapper: wrapperFor("/items?location_id=bay-3"),
    });

    expect(result.current.list.values.storageFilter).toBe("bay-3");
  });

  it("applies a param that arrives from an in-app link", () => {
    const { result } = renderHook(useSubject, {
      wrapper: wrapperFor("/items"),
    });
    expect(result.current.list.values.storageFilter).toBe("");

    act(() => result.current.navigate("/items?location_id=bay-3"));

    expect(result.current.list.values.storageFilter).toBe("bay-3");
    expect(result.current.list.isNarrowed).toBe(true);
  });

  it("clears the filter when the param leaves the URL again", () => {
    const { result } = renderHook(useSubject, {
      wrapper: wrapperFor("/items?location_id=bay-3"),
    });

    act(() => result.current.navigate("/items"));

    expect(result.current.list.values.storageFilter).toBe("");
    expect(result.current.list.isNarrowed).toBe(false);
  });

  it("reads the boolean form keyed by its param value", () => {
    const { result } = renderHook(useSubject, {
      wrapper: wrapperFor("/items"),
    });

    act(() => result.current.navigate("/items?filter=expiring"));
    expect(result.current.list.values.expiringFilter).toBe(true);

    act(() => result.current.navigate("/items?filter=expired"));
    expect(result.current.list.values.expiringFilter).toBe(false);
  });

  it("is exactly what the address names: a link replaces the whole question", () => {
    const { result } = renderHook(useSubject, {
      wrapper: wrapperFor("/items"),
    });

    act(() => result.current.list.setFilter("categoryFilter", "dairy"));
    act(() => result.current.navigate("/items?location_id=bay-3"));

    expect(result.current.list.values.categoryFilter).toBe("");
    expect(result.current.list.values.storageFilter).toBe("bay-3");
  });
});

function useWritableSubject() {
  return {
    list: useFilteredList(DEFS, { limit: 20, searchDebounceMs: 0 }),
    location: useLocation(),
    navigate: useNavigate(),
  };
}

describe("useFilteredList — explicit URL writes", () => {
  // The router commits an address in a transition, so a second tap can arrive
  // while the screen still renders the address from before the first one. On a
  // busy phone the first chip dropped out of the address, and the sync back
  // from the address then switched it off under the reader's thumb.
  it("keeps a chip ticked before the address of the last one was rendered", async () => {
    const { result } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/items"),
    });
    await act(async () => {
      result.current.list.setFilter("expiringFilter", true);
      await Promise.resolve();
      result.current.list.setFilter("expiredFilter", true);
    });
    expect(
      new URLSearchParams(result.current.location.search).get("filter"),
    ).toBe("expiring,expired");
    expect(result.current.list.values.expiringFilter).toBe(true);
    expect(result.current.list.values.expiredFilter).toBe(true);
  });

  it("builds on an address someone else navigated to, not on its own last write", () => {
    const { result } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/items"),
    });
    act(() => result.current.list.setFilter("expiringFilter", true));
    act(() => result.current.navigate("/items?location_id=bay-3"));
    act(() => result.current.list.setFilter("expiredFilter", true));
    const params = new URLSearchParams(result.current.location.search);
    expect(params.get("location_id")).toBe("bay-3");
    expect(params.get("filter")).toBe("expired");
  });

  it("clears a linked filter from the address and keeps it cleared on reload", () => {
    const { result, unmount } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/items?location_id=bay-3&unrelated=kept"),
    });
    act(() => result.current.list.setFilter("storageFilter", ""));
    expect(result.current.location.search).toBe("?unrelated=kept");
    const address =
      result.current.location.pathname + result.current.location.search;
    unmount();
    const reloaded = renderHook(useWritableSubject, {
      wrapper: wrapperFor(address),
    });
    expect(reloaded.result.current.list.values.storageFilter).toBe("");
  });

  it("writes string and named boolean filters while preserving other parameters", () => {
    const { result } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/items?unrelated=kept"),
    });
    act(() => result.current.list.setFilter("storageFilter", "bay-4"));
    act(() => result.current.list.setFilter("expiringFilter", true));
    const params = new URLSearchParams(result.current.location.search);
    expect(params.get("location_id")).toBe("bay-4");
    expect(params.get("filter")).toBe("expiring");
    expect(params.get("unrelated")).toBe("kept");
    act(() => result.current.list.setFilter("expiringFilter", false));
    expect(
      new URLSearchParams(result.current.location.search).has("filter"),
    ).toBe(false);
  });

  it("keeps several chips sharing one parameter on together, and after a reload", () => {
    const { result, unmount } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/items"),
    });
    act(() => result.current.list.setFilter("expiringFilter", true));
    act(() => result.current.list.setFilter("expiredFilter", true));
    expect(result.current.list.values.expiringFilter).toBe(true);
    expect(result.current.list.values.expiredFilter).toBe(true);
    const address =
      result.current.location.pathname + result.current.location.search;
    unmount();
    const reloaded = renderHook(useWritableSubject, {
      wrapper: wrapperFor(address),
    });
    expect(reloaded.result.current.list.values.expiringFilter).toBe(true);
    expect(reloaded.result.current.list.values.expiredFilter).toBe(true);
    act(() => reloaded.result.current.list.setFilter("expiringFilter", false));
    expect(reloaded.result.current.list.values.expiredFilter).toBe(true);
    expect(reloaded.result.current.location.search).toBe("?filter=expired");
  });

  it("continues to follow navigation without writing over the destination", () => {
    const { result } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/items"),
    });
    act(() => result.current.list.setFilter("storageFilter", "bay-4"));
    act(() => result.current.navigate("/items?location_id=bay-5"));
    expect(result.current.list.values.storageFilter).toBe("bay-5");
    expect(result.current.location.search).toBe("?location_id=bay-5");
  });

  it("keeps a filter with no param of its own under its name", () => {
    const { result } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/items"),
    });
    act(() => result.current.list.setFilter("unnamed", "kept"));
    expect(result.current.location.search).toBe("?unnamed=kept");
  });
});

describe("useFilteredList — the list as it stood", () => {
  const reopen = (location: { pathname: string; search: string }) =>
    renderHook(useWritableSubject, {
      wrapper: wrapperFor(location.pathname + location.search),
    }).result;

  it("finds search, filter, page and page size again after leaving", () => {
    const { result, unmount } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/items"),
    });
    act(() => result.current.list.setSearchInput("rice"));
    act(() => result.current.list.setFilter("categoryFilter", "dry"));
    act(() => result.current.list.setLimit(50));
    act(() => result.current.list.onNext());
    act(() => result.current.list.onNext());
    const left = result.current.location;
    unmount();

    const { list } = reopen(left).current;
    expect(list.searchInput).toBe("rice");
    expect(list.search).toBe("rice");
    expect(list.values.categoryFilter).toBe("dry");
    expect(list.limit).toBe(50);
    expect(list.skip).toBe(100);
  });

  it("follows Back: the field, the filters and the page", () => {
    const { result } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/items?search=rice&page=3"),
    });
    act(() => result.current.navigate("/items?search=oats"));
    expect(result.current.list.searchInput).toBe("oats");
    expect(result.current.list.skip).toBe(0);

    act(() => result.current.navigate(-1));

    expect(result.current.list.searchInput).toBe("rice");
    expect(result.current.list.skip).toBe(40);
  });

  it("returns to the first page on a new search or page size", () => {
    const { result } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/items?page=3"),
    });
    act(() => result.current.list.setSearchInput("rice"));
    expect(result.current.location.search).toBe("?search=rice");

    act(() => result.current.list.onNext());
    act(() => result.current.list.setLimit(50));
    expect(result.current.list.skip).toBe(0);
  });

  it("walks a cursor-paged list forward and back through the address", () => {
    const { result, unmount } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/moves"),
    });
    act(() => result.current.list.goNext("c1"));
    act(() => result.current.list.goNext("c2"));
    // A second press before the next page arrives does not walk twice.
    act(() => result.current.list.goNext("c2"));
    const left = result.current.location;
    unmount();

    const again = reopen(left);
    expect(again.current.list.page).toBe(2);
    expect(again.current.list.cursor).toBe("c2");
    act(() => again.current.list.goPrev());
    expect(again.current.list.cursor).toBe("c1");
    act(() => again.current.list.goPrev());
    expect(again.current.list.cursor).toBeUndefined();
    expect(again.current.location.search).toBe("");
  });

  it("keeps a bounded number of cursors, then goes back to the first page", () => {
    const { result } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/moves"),
    });
    for (let i = 1; i <= 25; i++) {
      act(() => result.current.list.goNext(`c${i}`));
    }
    expect(result.current.list.page).toBe(25);
    expect(
      new URLSearchParams(result.current.location.search).getAll("cursor"),
    ).toHaveLength(20);

    for (let i = 0; i < 20; i++) act(() => result.current.list.goPrev());

    expect(result.current.list.page).toBe(0);
    expect(result.current.list.cursor).toBeUndefined();
  });

  it("drops the cursors when the question changes", () => {
    const { result } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/moves?cursor=c1&page=2"),
    });
    act(() => result.current.list.setFilter("storageFilter", "bay-1"));
    expect(result.current.location.search).toBe("?location_id=bay-1");
  });

  it("does not count an order as narrowing, and keeps it through a clear", () => {
    const { result } = renderHook(useWritableSubject, {
      wrapper: wrapperFor("/items?order=name"),
    });
    expect(result.current.list.isNarrowed).toBe(false);
    act(() => result.current.list.setFilter("storageFilter", "bay-1"));
    act(() => result.current.list.setSearchInput("rice"));
    act(() => result.current.list.clearFilters());
    expect(result.current.location.search).toBe("?order=name");
    expect(result.current.list.searchInput).toBe("");
  });
});
