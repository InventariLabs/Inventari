import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRouteScroll } from "./useRouteScroll";
import { fakeClock, passTime } from "@/test/time";

function Shell() {
  useRouteScroll();
  const navigate = useNavigate();
  return (
    <>
      <Link to="/list/1">detail</Link>
      <Link to="/list#part">part</Link>
      <Link to="/list">whole</Link>
      <button onClick={() => navigate(-1)}>back</button>
      <button onClick={() => navigate("/list", { replace: true })}>
        drop the hash
      </button>
    </>
  );
}

function setScroll(y: number) {
  Object.defineProperty(window, "scrollY", { value: y, configurable: true });
  window.dispatchEvent(new Event("scroll"));
}

describe("useRouteScroll", () => {
  let scrollTo: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    sessionStorage.clear();
    scrollTo = vi.fn();
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    // A page tall enough to reach 900.
    Object.defineProperty(document.documentElement, "scrollHeight", {
      value: 5000,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 800,
      configurable: true,
    });
  });
  afterEach(() => setScroll(0));

  function renderAt(path: string) {
    return render(
      <MemoryRouter initialEntries={["/list", path]} initialIndex={1}>
        <Shell />
      </MemoryRouter>,
    );
  }

  it("opens a screen reached by a link at its top", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/list"]}>
        <Shell />
      </MemoryRouter>,
    );
    setScroll(900);
    scrollTo.mockClear();

    await user.click(screen.getByRole("link", { name: "detail" }));

    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 0));
  });

  it("scrolls to the top when a link leaves a section of the same page", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/list#part"]}>
        <Shell />
      </MemoryRouter>,
    );
    setScroll(900);
    scrollTo.mockClear();

    await user.click(screen.getByRole("link", { name: "whole" }));

    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 0));
  });

  it("leaves the position alone when the hash is taken off in place", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/list#part"]}>
        <Shell />
      </MemoryRouter>,
    );
    setScroll(900);
    scrollTo.mockClear();

    await user.click(screen.getByRole("button", { name: "drop the hash" }));

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("returns to where the earlier screen was left when going back", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/list"]}>
        <Shell />
      </MemoryRouter>,
    );
    setScroll(900);
    await user.click(screen.getByRole("link", { name: "detail" }));
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 0));
    setScroll(0);
    scrollTo.mockClear();

    await act(async () => {
      await user.click(screen.getByRole("button", { name: "back" }));
    });

    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 900));
  });

  it("returns to where the page stood at the tap when its scroll is not yet reported", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/list"]}>
        <Shell />
      </MemoryRouter>,
    );
    setScroll(900);
    // The page has moved on; the browser says so only with the next frame.
    Object.defineProperty(window, "scrollY", {
      value: 520,
      configurable: true,
    });
    await user.click(screen.getByRole("link", { name: "detail" }));
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 0));
    setScroll(0);
    scrollTo.mockClear();

    await act(async () => {
      await user.click(screen.getByRole("button", { name: "back" }));
    });

    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 520));
  });

  it("keeps trying while the page is still too short to reach the position", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/list"]}>
        <Shell />
      </MemoryRouter>,
    );
    setScroll(900);
    await user.click(screen.getByRole("link", { name: "detail" }));
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 0));
    // The list is fetched again: only 700 px of it is there at first.
    Object.defineProperty(document.documentElement, "scrollHeight", {
      value: 1500,
      configurable: true,
    });
    scrollTo.mockClear();

    await act(async () => {
      await user.click(screen.getByRole("button", { name: "back" }));
    });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 700));
    expect(scrollTo).not.toHaveBeenCalledWith(0, 900);

    Object.defineProperty(document.documentElement, "scrollHeight", {
      value: 5000,
      configurable: true,
    });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 900));
  });

  it("holds the position while the page settles after first reaching it", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/list"]}>
        <Shell />
      </MemoryRouter>,
    );
    setScroll(900);
    await user.click(screen.getByRole("link", { name: "detail" }));
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 0));
    setScroll(0);

    await act(async () => {
      await user.click(screen.getByRole("button", { name: "back" }));
    });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 900));
    scrollTo.mockClear();

    // The screen that was left still had its header in the shell when the
    // position was reached; the list's own, 52 px lower, replaces it, and the
    // browser moves the view with the content above it.
    Object.defineProperty(document.documentElement, "scrollHeight", {
      value: 4948,
      configurable: true,
    });
    setScroll(848);

    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 900));
  });

  it("does not pull a reader back once they have touched the page", async () => {
    // The restore runs frame by frame; the clock gives it frames to take.
    fakeClock();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <MemoryRouter initialEntries={["/list"]}>
        <Shell />
      </MemoryRouter>,
    );
    setScroll(900);
    await user.click(screen.getByRole("link", { name: "detail" }));
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 0));
    Object.defineProperty(document.documentElement, "scrollHeight", {
      value: 1000,
      configurable: true,
    });
    scrollTo.mockClear();
    await user.click(screen.getByRole("button", { name: "back" }));
    await waitFor(() => expect(scrollTo).toHaveBeenCalled());

    window.dispatchEvent(new Event("touchstart"));
    scrollTo.mockClear();
    await passTime(80);

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("leaves the position alone when only the query string changes", () => {
    renderAt("/list?q=x");
    expect(scrollTo).not.toHaveBeenCalledWith(0, 0);
  });
});
