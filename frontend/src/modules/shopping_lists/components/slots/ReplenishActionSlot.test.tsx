/**
 * The dashboard's replenish door, as the shopping lists draw it.
 *
 * It reads the engine's own answer — the one the modal behind it shows — and
 * is a write: the modal's only answer puts rows on a list.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { ModulesProvider } from "@/contexts/ModulesContext";
import ReplenishActionSlot from "./ReplenishActionSlot";
import { settle } from "@/test/time";

const canWrite = vi.hoisted(() => ({ value: true }));
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => canWrite.value,
}));

const peas = {
  item_id: "peas",
  name: "Frozen peas",
  quantity: 1,
  priority: 0,
  source: "low_stock",
};

function serve(suggestions: object[], alreadyListed = 0) {
  server.use(
    http.get("*/shopping-lists/suggestions", () =>
      HttpResponse.json({
        suggestions,
        already_listed_count: alreadyListed,
      }),
    ),
    http.get("*/shopping-lists", () => HttpResponse.json(onePage([]))),
  );
}

function renderDoor(onOpen = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ModulesProvider>
          <ReplenishActionSlot data={{ onOpen }} />
        </ModulesProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onOpen;
}

describe("the replenish door", () => {
  beforeEach(() => {
    canWrite.value = true;
  });

  it("opens the modal when the engine proposes something", async () => {
    serve([peas]);
    const onOpen = renderDoor();

    await userEvent.click(
      await screen.findByRole("button", { name: /review what to reorder/i }),
    );
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("stays shut for an account that cannot write the list", async () => {
    // The door is the write: it opens a modal whose only answer, "Add
    // selected", writes shopping-list rows the account may only read.
    canWrite.value = false;
    serve([peas]);
    renderDoor();

    await settle();
    expect(
      screen.queryByRole("button", { name: /review what to reorder/i }),
    ).not.toBeInTheDocument();
  });

  it("stays quiet when the engine proposes nothing", async () => {
    // The door reads the engine's own answer, not the tile counting
    // shortages: an item can be below its threshold and still be filtered
    // out of the proposals — already on a list, stock in transit, outside an
    // internal location — and expired goods are thrown out, not reordered.
    // Gated on the shortage row instead, the button stood open over an empty
    // modal; the measured path was "Review what to reorder, add, come back".
    serve([]);
    renderDoor();

    await settle();
    expect(
      screen.queryByRole("button", { name: /review what to reorder/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/stock in use elsewhere/i)).toBeNull();
  });

  it("says the proposals are already on the list, and opens that list", async () => {
    // The household had nothing in use anywhere; the engine proposed
    // nothing because every short product stood on "Shopping list 5
    // December". The card blamed a purchasing rule that had withheld
    // nothing.
    serve([], 2);
    server.use(
      http.get("*/shopping-lists", () =>
        HttpResponse.json(
          onePage([{ id: "list-1", name: "Shopping list 5 December" }]),
        ),
      ),
      http.get("*/shopping-lists/list-1", () =>
        HttpResponse.json({
          id: "list-1",
          name: "Shopping list 5 December",
          items: [],
          status: "active",
        }),
      ),
    );
    renderDoor();

    expect(
      await screen.findByText(/already on your shopping list/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/stock in use elsewhere/i)).toBeNull();
    const link = await screen.findByRole("link", {
      name: "Shopping list 5 December",
    });
    expect(link).toHaveAttribute("href", "/shopping-lists/list-1");
  });

  it("is not drawn for an account that cannot write", async () => {
    canWrite.value = false;
    let reads = 0;
    server.use(
      http.get("*/shopping-lists/suggestions", () => {
        reads += 1;
        return HttpResponse.json({
          suggestions: [peas],
          already_listed_count: 0,
        });
      }),
    );
    renderDoor();
    await settle();

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/permission/i)).toBeNull();
    expect(reads).toBe(0);
  });

  it("says nothing about a shut door while the door is open", async () => {
    serve([peas]);
    renderDoor();
    await screen.findByRole("button", { name: /review what to reorder/i });
    expect(screen.queryByText(/stock in use elsewhere/i)).toBeNull();
    expect(screen.queryByText(/already on your shopping list/i)).toBeNull();
  });
});
