/**
 * The thread between picking and cooking is pulled once.
 *
 * Picking the ingredients and then cooking them is one dinner, so the cook
 * names the run the picking opened. But the name stayed in the flow after it
 * was used: cooking the same recipe a second time from the same card handed
 * over the same run again, and the second rating overwrote the first
 * evening's — one entry where there were two meals.
 *
 * Consumed once, then. And only when it really was consumed: a cook closed
 * without recording anything has not used the thread, and the dinner it was
 * picked for is still waiting to be cooked.
 */
import { useState, type ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { RecipeCookingFlow } from "./RecipeCookingFlow";
import { rememberPickedRun } from "../pickedRun";
import type { PickingItem } from "../types/core";

const seen = vi.hoisted(() => ({
  sessionIds: [] as (string | undefined)[],
  substitutes: [] as (Record<string, string> | undefined)[],
}));

/** The lines of the recipe as the server has them now. */
const server = vi.hoisted(() => ({
  ingredients: [] as {
    ingredient_id: string;
    substitute: { name: string } | null;
  }[],
  /** The lines of the run the picking screen closes. */
  picked: [] as PickingItem[],
  state: "read" as "read" | "loading" | "failed",
  refetch: vi.fn(),
}));

vi.mock("@/modules/recipes/hooks/useRecipes", () => ({
  useRecipeAvailability: () => ({
    data: server.state === "read" ? server : undefined,
    isPending: server.state === "loading",
    isError: server.state === "failed",
    error: server.state === "failed" ? new Error("boom") : null,
    refetch: server.refetch,
  }),
}));

vi.mock("./PickingView", () => ({
  default: ({
    onClose,
  }: {
    onClose: (completed?: boolean, sessionId?: string) => void;
  }) => (
    <button
      onClick={() => {
        // Closing the run on the server is what keeps it on the device.
        rememberPickedRun("r1", "picked-1", server.picked);
        onClose(true, "picked-1");
      }}
    >
      finish picking
    </button>
  ),
}));

vi.mock("./CookingMode", () => ({
  default: ({
    pickingSessionId,
    substitutes,
    substitutesNotice,
    onSessionConsumed,
    onClose,
  }: {
    pickingSessionId?: string;
    substitutes?: Record<string, string>;
    substitutesNotice?: ReactNode;
    onSessionConsumed?: () => void;
    onClose: () => void;
  }) => {
    seen.sessionIds.push(pickingSessionId);
    seen.substitutes.push(substitutes);
    return (
      <div>
        {substitutesNotice}
        <button
          onClick={() => {
            onSessionConsumed?.();
            onClose();
          }}
        >
          record and close
        </button>
        <button onClick={onClose}>abandon</button>
      </div>
    );
  },
}));

/** Mirrors what the recipe page does with the two screens. */
function Harness({ startPicking = true }: { startPicking?: boolean }) {
  const [picking, setPicking] = useState(startPicking);
  const [cooking, setCooking] = useState(false);

  return (
    <>
      <button onClick={() => setPicking(true)}>pick</button>
      <button onClick={() => setCooking(true)}>cook</button>
      <RecipeCookingFlow
        recipeId="r1"
        recipeName="Pancakes"
        instructions={"1. Mix\n2. Fry"}
        activeServings={3}
        baseServings={2}
        picking={picking}
        cooking={cooking}
        onPickingClose={() => {
          setPicking(false);
        }}
        onCookingClose={() => {
          setCooking(false);
        }}
      />
    </>
  );
}

function pickThenCook() {
  fireEvent.click(screen.getByRole("button", { name: "finish picking" }));
  fireEvent.click(screen.getByRole("button", { name: "cook" }));
}

const margarine = [
  { ingredient_id: "butter", substitute: { name: "Margarine" } },
  { ingredient_id: "flour", substitute: null },
];

const shownSubstitutes = () => seen.substitutes[seen.substitutes.length - 1];

beforeEach(() => {
  seen.sessionIds = [];
  seen.substitutes = [];
  localStorage.clear();
  server.ingredients = [];
  server.picked = [];
  server.state = "read";
  server.refetch.mockClear();
});

describe("RecipeCookingFlow — the thread is pulled once", () => {
  it("hands the picked run to the cook that follows it", () => {
    render(<Harness />);

    pickThenCook();

    expect(seen.sessionIds[seen.sessionIds.length - 1]).toBe("picked-1");
  });

  it("does not hand the same run to a second cook", () => {
    render(<Harness />);
    pickThenCook();

    fireEvent.click(screen.getByRole("button", { name: "record and close" }));
    fireEvent.click(screen.getByRole("button", { name: "cook" }));

    // The first dinner owns that run now; this one opens its own entry.
    expect(seen.sessionIds[seen.sessionIds.length - 1]).toBeUndefined();
  });

  it("keeps the run when the cook was closed without recording anything", () => {
    render(<Harness />);
    pickThenCook();

    fireEvent.click(screen.getByRole("button", { name: "abandon" }));
    fireEvent.click(screen.getByRole("button", { name: "cook" }));

    // Nothing was written, so the picked dinner is still uncooked — dropping
    // the thread here would record it twice.
    expect(seen.sessionIds[seen.sessionIds.length - 1]).toBe("picked-1");
  });
});

describe("RecipeCookingFlow — the substitutes the cook reads", () => {
  it("hands over the ones chosen for the recipe's lines", () => {
    server.ingredients = margarine;
    render(<Harness startPicking={false} />);

    fireEvent.click(screen.getByRole("button", { name: "cook" }));

    expect(shownSubstitutes()).toEqual({ butter: "Margarine" });
  });

  it("keeps the ones a run was picked with until that dinner is recorded", () => {
    // A finished picking drops the choices, so the availability names none.
    server.picked = [
      { ingredient_id: "butter", substitute_name: "Margarine" } as PickingItem,
    ];
    render(<Harness />);

    pickThenCook();

    expect(shownSubstitutes()).toEqual({ butter: "Margarine" });
    fireEvent.click(screen.getByRole("button", { name: "record and close" }));
    fireEvent.click(screen.getByRole("button", { name: "cook" }));
    expect(shownSubstitutes()).toEqual({});
  });
});

describe("RecipeCookingFlow — substitutes not known", () => {
  const cook = () => {
    render(<Harness startPicking={false} />);
    fireEvent.click(screen.getByRole("button", { name: "cook" }));
  };

  it("says they could not be checked, and reads them again on request", () => {
    server.state = "failed";
    cook();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not check for substitutes",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(server.refetch).toHaveBeenCalledOnce();
  });

  it("shows that they are still being read", () => {
    server.state = "loading";
    cook();

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing once they are read", () => {
    cook();

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
