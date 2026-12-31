import { useCallback, useState, type ComponentProps } from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/PageHeader";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { server } from "@/test/mocks/server";
import { signInWith } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import StockTakeCountingPage from "./StockTakeCountingPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));

let stored = 72;
let patches: number[] = [];
let answer: () => void = () => {};
let refuse = false;

const HeaderHost = () => {
  const [header, setState] = useState<ComponentProps<typeof PageHeader>>({
    title: "",
  });
  const setHeader = useCallback(
    (next: ComponentProps<typeof PageHeader>) => setState(next),
    [],
  );
  return (
    <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
      <PageHeader {...header} />
      <StockTakeCountingPage />
    </PageHeaderContext.Provider>
  );
};

/** Types 5 over the 72 and follows the header's link to the level above straight away. */
const countThenGoBack = async (beforeTyping: () => void = () => {}) => {
  const user = userEvent.setup();
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false, gcTime: 0 } },
        })
      }
    >
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Routes>
          <Route path="/stock-takes/:id" element={<HeaderHost />} />
          <Route path="/inventory/stock-takes" element={<p>The list</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const box = await screen.findByRole("textbox", {
    name: "Counted quantity of Milk",
  });
  beforeTyping();
  await user.clear(box);
  await user.type(box, "5");
  await user.click(screen.getByRole("link", { name: "Back" }));
};

const prompt = () =>
  screen.queryByRole("alertdialog", { name: "Unsaved changes" });

beforeEach(() => {
  signInWith(["stock_takes:write"]);
  stored = 72;
  patches = [];
  refuse = false;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  server.use(
    http.get("/api/v1/stock-takes/1", () =>
      HttpResponse.json({
        id: "1",
        name: "Stock Take 1",
        location_id: "1",
        status: "in_progress",
        items_count: 1,
        items: [
          {
            id: "sti-1",
            item_id: "1",
            item_name: "Milk",
            system_quantity: 72,
            counted_quantity: stored,
            location_id: "1",
            is_discrepancy: 0,
          },
        ],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
    ),
    http.get("/api/v1/locations/1/items", () =>
      HttpResponse.json(onePage([{ id: "1", name: "Milk", quantity: 72 }])),
    ),
    http.patch(
      "/api/v1/stock-takes/1/items/:lineId/count",
      async ({ request }) => {
        const body = (await request.json()) as { counted_quantity: number };
        patches.push(body.counted_quantity);
        await answered;
        if (refuse) {
          return new HttpResponse(null, { status: 500 });
        }
        stored = body.counted_quantity;
        return HttpResponse.json({ id: "sti-1", counted_quantity: "5" });
      },
    ),
  );
});

afterEach(() => onlineManager.setOnline(true));

describe("StockTakeCountingPage — leaving right after typing a count", () => {
  it("leaves without a question once the count is stored", async () => {
    await countThenGoBack();
    await waitFor(() => expect(patches).toEqual([5]));
    expect(prompt()).not.toBeInTheDocument();

    answer();

    expect(await screen.findByText("The list")).toBeInTheDocument();
    expect(prompt()).not.toBeInTheDocument();
    expect(stored).toBe(5);
  });

  it("says the save failed and asks before leaving", async () => {
    refuse = true;
    await countThenGoBack();
    await waitFor(() => expect(patches).toEqual([5]));
    expect(prompt()).not.toBeInTheDocument();

    answer();

    await waitFor(() => expect(prompt()).toBeInTheDocument());
    expect(toast.error).toHaveBeenCalledWith(
      "Failed to save the count of Milk",
    );
    expect(screen.queryByText("The list")).not.toBeInTheDocument();
  });

  it("asks at once when offline, where the save cannot leave", async () => {
    await countThenGoBack(() => onlineManager.setOnline(false));

    await waitFor(() => expect(prompt()).toBeInTheDocument());
    expect(patches).toEqual([]);
  });
});
