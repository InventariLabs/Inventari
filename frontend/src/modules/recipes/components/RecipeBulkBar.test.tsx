import { describe, it, expect, vi } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { ReadableError } from "@/lib/errors";
import { RecipeBulkBar } from "./RecipeBulkBar";
import en from "@/modules/recipes/i18n/en.json";
import common from "@/i18n/locales/en/common.json";
import type { TFunction } from "i18next";
import type { RecipeCollection } from "@/modules/recipes/types/core";

const t = ((key: string, options?: Record<string, unknown>) => {
  const ns = key.startsWith("common:") ? common : en;
  const path = key.replace(/^(common|recipes):/, "").split(".");
  let value: unknown = ns;
  for (const part of path) {
    value = (value as Record<string, unknown> | undefined)?.[part];
  }
  if (typeof value !== "string") return key;
  return value.replace(/\{\{(\w+)\}\}/g, (_: string, name: string) =>
    String(options?.[name] ?? ""),
  );
}) as unknown as TFunction;

const collection = (id: string, name: string): RecipeCollection => ({
  id,
  name,
  icon: null,
  parent_id: null,
  recipe_count: 0,
  children: [],
});

const baseProps = {
  open: true,
  selectedCount: 2,
  allSelected: false,
  isBusy: false,
  collections: [collection("c1", "Dinners")],
  onSelectAll: vi.fn(),
  onTag: vi.fn(),
  onDelete: vi.fn(),
  onAddToCollection: vi.fn().mockResolvedValue(undefined),
  onClear: vi.fn(),
  t,
};

describe("RecipeBulkBar — select all", () => {
  it("offers Select all and calls onSelectAll", () => {
    render(<RecipeBulkBar {...baseProps} />);
    const button = screen.getByRole("button", { name: "Select all" });
    fireEvent.click(button);
    expect(baseProps.onSelectAll).toHaveBeenCalledTimes(1);
  });

  it("switches the label to Deselect all when all are selected", () => {
    render(<RecipeBulkBar {...baseProps} allSelected />);
    expect(
      screen.getByRole("button", { name: "Deselect all" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Select all" }),
    ).not.toBeInTheDocument();
  });
});

describe("RecipeBulkBar — one row above the phone navigation", () => {
  it("keeps its actions on one line and clears the module nav", () => {
    render(<RecipeBulkBar {...baseProps} />);

    const toolbar = screen.getByRole("toolbar");
    expect(toolbar).toHaveClass("flex-nowrap");
    expect(toolbar).not.toHaveClass("flex-wrap");

    // The bar sits above the module navigation; its rows must not cover it.
    const bar = toolbar.parentElement!;
    expect(bar.className).toContain("--mobile-nav-height");
    expect(bar.className).toContain("md:bottom-0");
  });
});

describe("RecipeBulkBar — add to collection", () => {
  it("adds the selected recipes to the picked collection", async () => {
    render(<RecipeBulkBar {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: "Add to collection" }));
    fireEvent.click(screen.getByText("Dinners"));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(baseProps.onAddToCollection).toHaveBeenCalledWith("c1");
    // The menu's close transition settles one tick after the click.
    await act(async () => {});
  });

  it("keeps the picker, the choice and the reason when adding fails", async () => {
    const onAddToCollection = vi
      .fn()
      .mockRejectedValueOnce(new ReadableError("Added: 1 of 2."))
      .mockResolvedValue(undefined);
    render(
      <RecipeBulkBar
        {...baseProps}
        collections={[collection("c1", "Dinners"), collection("c2", "Lunches")]}
        onAddToCollection={onAddToCollection}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add to collection" }));
    fireEvent.click(screen.getByText("Lunches"));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Added: 1 of 2.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(screen.queryByText("Lunches")).not.toBeInTheDocument(),
    );
    expect(onAddToCollection.mock.calls).toEqual([["c2"], ["c2"]]);
  });

  it("gives the collection rows room for their focus ring", () => {
    render(<RecipeBulkBar {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: "Add to collection" }));

    const row = screen.getByText("Dinners").closest("button")!;
    const list = row.parentElement!;
    expect(list).toHaveClass("p-1.5");
  });

  it("hides the collection action when there are no collections", () => {
    render(<RecipeBulkBar {...baseProps} collections={[]} />);
    expect(
      screen.queryByRole("button", { name: "Add to collection" }),
    ).not.toBeInTheDocument();
  });
});

describe("RecipeBulkBar — tag sheet", () => {
  it("stays open with the refusal and the typed tags when tagging fails", async () => {
    const onTag = vi.fn().mockRejectedValue(new Error("Bulk operation failed"));
    render(<RecipeBulkBar {...baseProps} onTag={onTag} />);
    fireEvent.click(screen.getByRole("button", { name: /Tag/ }));
    const field = screen.getByPlaceholderText(en.bulk.tag_placeholder);
    fireEvent.change(field, { target: { value: "Quick, Dinner" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Bulk operation failed",
    );
    expect(onTag).toHaveBeenCalledWith(["quick", "dinner"]);
    expect(screen.getByPlaceholderText(en.bulk.tag_placeholder)).toHaveValue(
      "Quick, Dinner",
    );
  });
});

describe("RecipeBulkBar — how many tags one Apply takes", () => {
  const typeTags = (value: string) => {
    fireEvent.click(screen.getByRole("button", { name: /Tag/ }));
    fireEvent.change(screen.getByPlaceholderText(en.bulk.tag_placeholder), {
      target: { value },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  };

  it("says how many tags fit before anything is typed", () => {
    render(<RecipeBulkBar {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Tag/ }));

    expect(
      screen.getByText("Separate tags with commas, up to 20 at a time"),
    ).toBeInTheDocument();
  });

  it("refuses a 21st tag in the reader's words, before any request", async () => {
    const onTag = vi.fn().mockResolvedValue(undefined);
    render(<RecipeBulkBar {...baseProps} onTag={onTag} />);
    typeTags(Array.from({ length: 21 }, (_, i) => `t${i}`).join(","));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "At most 20 tags can be added at once, and this list has 21.",
    );
    expect(onTag).not.toHaveBeenCalled();
  });

  it("counts a tag typed twice once", async () => {
    const onTag = vi.fn().mockResolvedValue(undefined);
    render(<RecipeBulkBar {...baseProps} onTag={onTag} />);
    const twenty = Array.from({ length: 20 }, (_, i) => `t${i}`);
    typeTags([...twenty, "T0", " t1 "].join(","));

    await act(async () => {});
    expect(onTag).toHaveBeenCalledWith(twenty);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("RecipeBulkBar — delete", () => {
  it("says meal plans that use the recipes lose those meals", () => {
    render(<RecipeBulkBar {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));

    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Meal plans that include a deleted recipe lose those meals.",
    );
  });
});
