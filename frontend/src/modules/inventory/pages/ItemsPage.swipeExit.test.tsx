import {
  renderRouted as render,
  screen,
  fireEvent,
  act,
  waitFor,
} from "@/test/utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import ItemsPage from "./ItemsPage";
import { signInWith, signOut } from "@/test/auth";
import { mockPhoneViewport } from "@/test/viewport";

beforeEach(() => signInWith(["items:read", "items:write", "items:delete"]));
afterEach(() => {
  signOut();
  vi.useRealTimers();
});

/**
 * The list is where a swipe is answered, and the promise belongs to the Undo
 * window, not to the row: leaving the list inside that window still books
 * the answer, and only Undo takes it back.
 */
describe("ItemsPage — a swipe answered before the list is left", () => {
  beforeEach(() => mockPhoneViewport("(max-width: 1023px)"));

  it("books the answer when the list unmounts inside the Undo window", async () => {
    let booked: { id: string; body: unknown } | null = null;
    server.use(
      http.patch("/api/v1/items/:id/consume", async ({ params, request }) => {
        booked = {
          id: String(params.id),
          body: await request.json(),
        };
        return HttpResponse.json({
          id: params.id,
          name: "Test Item",
          quantity: "0",
          unit: "pcs",
          updated_at: new Date().toISOString(),
        });
      }),
    );

    const { unmount } = render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <ItemsPage />
      </PageHeaderContext.Provider>,
    );

    await screen.findByText("Test Item");
    vi.useFakeTimers();

    const row = screen.getByTestId("item-row");
    fireEvent.touchStart(row, { touches: [{ clientX: 300, clientY: 100 }] });
    fireEvent.touchMove(row, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(row);
    fireEvent.click(screen.getByRole("button", { name: "Consumed" }));

    // The answer is not booked while the reader can still take it back.
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(booked).toBeNull();

    // Leaving the list inside the window is not Undo: the booking still runs.
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    vi.useRealTimers();

    await waitFor(() => expect(booked).not.toBeNull());
    expect(booked).toMatchObject({
      id: "1",
      body: { quantity: 10, reason: "USED" },
    });
  });
});
