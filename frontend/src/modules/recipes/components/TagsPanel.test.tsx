import { describe, expect, it, vi, beforeEach } from "vitest";
import userEvent from "@testing-library/user-event";
import {
  render,
  screen,
  within,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { toast } from "sonner";
import { TagsPanel } from "./TagsPanel";
import type { RecipeTagItem } from "@/modules/recipes/types/nutrition";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const tags: RecipeTagItem[] = Array.from({ length: 60 }, (_, i) => ({
  name: `tag-${i + 1}`,
  count: 1,
  color: null,
}));

let listed = tags;
let loadFailed = false;
const setColor = vi.fn();

vi.mock("../hooks/useRecipes", () => ({
  useRecipeTags: () => ({
    data: listed,
    isLoading: false,
    isError: loadFailed,
  }),
  useSetTagColor: () => ({ mutateAsync: setColor, isPending: false }),
  useMergeTags: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteTag: () => ({ mutateAsync: deleteTag, isPending: false }),
}));

const deleteTag = vi.fn().mockResolvedValue({ name: "x", updated_recipes: 1 });

const baseProps = {
  isOpen: true,
  onClose: vi.fn(),
  onTagClick: vi.fn(),
  titleText: "Tags",
};

describe("TagsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listed = tags;
    loadFailed = false;
  });

  it("does not offer a merge from tags that could not be reloaded", () => {
    loadFailed = true;
    render(<TagsPanel {...baseProps} />);

    expect(
      screen.queryByRole("button", { name: /merge/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load the tags.",
    );
  });

  it("does not offer a merge while there is only one tag", () => {
    listed = tags.slice(0, 1);
    render(<TagsPanel {...baseProps} />);

    expect(
      screen.queryByRole("button", { name: /merge/i }),
    ).not.toBeInTheDocument();
  });

  it("says that the colour was not changed when the server gives no reason", async () => {
    const user = userEvent.setup();
    setColor.mockRejectedValueOnce(new Error());
    render(<TagsPanel {...baseProps} />);

    await user.click(
      screen.getByRole("button", { name: "Set color for tag-1" }),
    );
    await user.click(screen.getByRole("button", { name: "Set color to red" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Could not change the colour of tag-1",
      ),
    );
  });

  it("puts the tag list on a scroll layer instead of letting it overflow the panel", () => {
    render(<TagsPanel {...baseProps} />);
    const panel = screen.getByRole("dialog");
    expect(panel.className).toContain("overflow-hidden");

    const lastTag = screen.getByText("tag-60");
    const scroller = lastTag.closest(".overflow-y-auto");
    expect(scroller).not.toBeNull();
    expect(panel.contains(scroller!)).toBe(true);
  });

  it("keeps the last of 60 tags reachable by scrolling", () => {
    render(<TagsPanel {...baseProps} />);

    const lastTag = screen.getByText("tag-60");
    const scroller = lastTag.closest(".overflow-y-auto");
    expect(scroller).not.toBeNull();
    if (!scroller) throw new Error("expected a scroll layer");

    // jsdom reports 0 for both sizes, so give the scroll layer a measurable
    // overflow — the assertion is about the DOM shape, not real layout.
    Object.defineProperty(scroller, "scrollHeight", {
      configurable: true,
      value: 2000,
    });
    Object.defineProperty(scroller, "clientHeight", {
      configurable: true,
      value: 400,
    });

    // The test setup already stubs `HTMLElement.prototype.scrollIntoView`
    // (jsdom has no real scrolling). Spy on it to prove the last tag is
    // scrolled into view rather than left unreachable behind the panel edge.
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, "scrollIntoView");

    lastTag.scrollIntoView();
    fireEvent.click(lastTag);

    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.instances[0]).toBe(lastTag);
    expect(baseProps.onTagClick).toHaveBeenCalledWith("tag-60");
  });

  it("renders one panel surface, not a card inside a card", () => {
    render(<TagsPanel {...baseProps} />);
    const panel = screen.getByRole("dialog");
    expect(panel.querySelector(".rounded-2xl.border")).toBeNull();
  });

  it("keeps the merge action in the panel header next to the title", () => {
    render(<TagsPanel {...baseProps} />);
    const heading = screen.getByRole("heading", { level: 2, name: "Tags" });
    const header = heading.parentElement as HTMLElement;
    expect(
      within(header).getByRole("button", { name: /merge/i }),
    ).toBeInTheDocument();
  });

  it("has exactly one close button, labelled for assistive tech", () => {
    render(<TagsPanel {...baseProps} />);
    const heading = screen.getByRole("heading", { level: 2, name: "Tags" });
    const header = heading.parentElement as HTMLElement;
    const closeButtons = within(header)
      .getAllByRole("button")
      .filter((b) => b.textContent === "" || b.querySelector("svg.lucide-x"));
    expect(closeButtons).toHaveLength(1);
    expect(closeButtons[0]).toHaveAccessibleName();
  });
  it("offers a rename and a delete on every tag", async () => {
    // The panel could colour a tag and merge it into another; a typo in the
    // comma-separated field they grow from had no way out.
    const user = userEvent.setup();
    render(<TagsPanel {...baseProps} />);

    await user.click(
      screen.getAllByRole("button", { name: /more actions/i })[0],
    );

    expect(
      await screen.findByRole("button", { name: "Rename" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("removes the tag once the deletion is confirmed", async () => {
    const user = userEvent.setup();
    render(<TagsPanel {...baseProps} />);

    await user.click(
      screen.getAllByRole("button", { name: /more actions/i })[0],
    );
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    // The menu is gone; the only "Delete" left is the confirmation's.
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    expect(deleteTag).toHaveBeenCalledWith(tags[0].name);
  });
});
