import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import {
  AttentionCard,
  sortBySeverity,
  type AttentionItem,
} from "@/components/ui/AttentionCard";

const quiet = {
  okText: "All under control",
  linkLabel: "Products",
  linkHref: "/inventory/items",
};

const items: AttentionItem[] = [
  {
    id: "low",
    severity: "low",
    title: "Frozen peas",
    reason: "low stock · 1 pc",
    where: "Basement freezer",
    href: "/inventory/items/low",
  },
  {
    id: "info",
    severity: "info",
    title: "Draft count",
    reason: "not started",
    href: "/inventory/counts/1",
  },
  {
    id: "expired",
    severity: "expired",
    title: "UHT milk",
    reason: "expired yesterday",
    where: "Fridge",
    href: "/inventory/items/expired",
  },
  {
    id: "expiring",
    severity: "expiring",
    title: "Yoghurt",
    reason: "expires tomorrow",
    where: "Fridge",
    href: "/inventory/items/expiring",
  },
];

function renderCard(props: Partial<Parameters<typeof AttentionCard>[0]> = {}) {
  return render(
    <MemoryRouter>
      <AttentionCard
        items={items}
        attentionLabel="4 items need attention"
        summary="84 products in 6 places"
        linkLabel="All"
        linkHref="/inventory/items"
        quiet={quiet}
        {...props}
      />
    </MemoryRouter>,
  );
}

describe("sortBySeverity", () => {
  it("puts expired first, then expiring, then low stock, then information", () => {
    expect(sortBySeverity(items).map((i) => i.id)).toEqual([
      "expired",
      "expiring",
      "low",
      "info",
    ]);
  });

  it("keeps the caller's order within one severity", () => {
    const same: AttentionItem[] = [
      { ...items[2], id: "a" },
      { ...items[2], id: "b" },
    ];
    expect(sortBySeverity(same).map((i) => i.id)).toEqual(["a", "b"]);
  });
});

describe("AttentionCard with something to report", () => {
  it("lists the rows by severity, each name a link to its record", () => {
    renderCard();
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((r) => within(r).getByRole("link").textContent)).toEqual([
      "UHT milk",
      "Yoghurt",
      "Frozen peas",
      "Draft count",
    ]);
    expect(within(rows[0]).getByRole("link")).toHaveAttribute(
      "href",
      "/inventory/items/expired",
    );
    // On a phone this link measured 312x20 — the name is the line, and the
    // line is 20px tall. text-sm sits on a 20px line, so 12px of padding a
    // side is the 44px floor below `md`, and the desktop row gives most of
    // it back.
    expect(within(rows[0]).getByRole("link").className).toContain("py-3");
    expect(within(rows[0]).getByRole("link").className).toContain("md:py-1");
  });

  it("leads with the count and the summary", () => {
    renderCard();
    expect(
      screen.getByRole("heading", { name: "4 items need attention" }),
    ).toBeInTheDocument();
    expect(screen.getByText("84 products in 6 places")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All" })).toHaveAttribute(
      "href",
      "/inventory/items",
    );
  });

  it("lets the actions fall under the heading instead of squeezing it", () => {
    // With an action beside the link the heading was left ~60px at 390px and
    // printed one word per line. jsdom has no layout, so this pins the rule:
    // the row wraps, and the heading group keeps a floor of its own.
    renderCard({ actions: <button type="button">Do something</button> });
    const heading = screen.getByRole("heading", {
      name: "4 items need attention",
    });
    const group = heading.parentElement?.parentElement;
    expect(group?.className).toContain("basis-48");
    expect(group?.parentElement?.className).toContain("flex-wrap");
    expect(screen.getByRole("link", { name: "All" }).parentElement).toBe(
      group?.parentElement,
    );
  });

  it("drops the link under a heading it would otherwise squeeze", () => {
    // A long link ("All assets (77)") beside it left the heading and totals a
    // narrow column at 390px. No floor here: a short link stays beside them,
    // and one that does not fit at their own width goes under.
    renderCard();
    const heading = screen.getByRole("heading", {
      name: "4 items need attention",
    });
    const group = heading.parentElement?.parentElement;
    expect(group?.parentElement?.className).toContain("flex-wrap");
    expect(group?.className.split(" ")).toContain("grow");
    expect(group?.className).not.toMatch(/\bbasis-|\bflex-1\b/);
    expect(screen.getByRole("link", { name: "All" }).parentElement).toBe(
      group?.parentElement,
    );
  });

  it("renders the location on every width — it wraps, it is not hidden", () => {
    // jsdom has no stylesheet, so the classes are all there is to read — and
    // on the whole way up: `hidden sm:flex` on a wrapper hides the place as
    // surely as on its own span.
    const hides = /^(?:.+:)?(?:hidden|invisible|sr-only)$/;
    renderCard();
    const where = screen.getAllByText("Fridge");
    expect(where).toHaveLength(2);
    for (const el of where) {
      for (let at: Element | null = el; at; at = at.parentElement) {
        expect([...at.classList].filter((c) => hides.test(c))).toEqual([]);
      }
    }
  });

  it("caps the rows and leaves the rest to the link", () => {
    renderCard({ maxItems: 2 });
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the rest itself when its link does not open them", async () => {
    renderCard({ maxItems: 2, showAllLabel: "Show all 4" });
    await userEvent.click(screen.getByRole("button", { name: "Show all 4" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(items.length);
    expect(screen.queryByRole("button", { name: "Show all 4" })).toBeNull();
  });

  it("offers nothing to show when every row is already there", () => {
    renderCard({ showAllLabel: "Show all 4" });
    expect(screen.queryByRole("button", { name: "Show all 4" })).toBeNull();
  });

  it("says when it holds fewer rows than the heading counts", () => {
    renderCard({ totalCount: 6 });
    expect(
      screen.getByText("4 of 6 positions on this card"),
    ).toBeInTheDocument();
  });

  it("says nothing when every counted record has a row", () => {
    renderCard({ totalCount: 4 });
    expect(screen.queryByText(/on this card/)).toBeNull();
  });

  it("opens a record from the name's link, and from nowhere else on the row", async () => {
    // React delegates onClick, so a clickable div carries no attribute to find
    // in the DOM. Only clicking it can tell.
    const user = userEvent.setup();
    const CurrentPath = () => <output>{useLocation().pathname}</output>;
    renderCard({ actions: <CurrentPath /> });
    const row = screen.getAllByRole("listitem")[0];

    await user.click(within(row).getByText("expired yesterday"));
    await user.click(row);
    expect(screen.getByRole("status")).toHaveTextContent(/^\/$/);

    await user.click(within(row).getByRole("link", { name: "UHT milk" }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "/inventory/items/expired",
    );
  });
});

describe("AttentionCard on a quiet day", () => {
  it("collapses to one line with the summary and a link, and no rows", () => {
    renderCard({ items: [] });
    expect(
      screen.getByRole("heading", { name: "All under control" }),
    ).toBeInTheDocument();
    expect(screen.getByText("84 products in 6 places")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Products" })).toHaveAttribute(
      "href",
      "/inventory/items",
    );
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.queryByText("4 items need attention")).toBeNull();
  });

  it.each(["rows", "strip"] as const)(
    "draws no green check over an empty workspace (%s)",
    (variant) => {
      const { container } = renderCard({
        variant,
        items: [],
        chips: [],
        quiet: { ...quiet, okText: "No products", neutral: true },
      });
      expect(
        screen.getByRole("heading", { name: "No products" }),
      ).toBeInTheDocument();
      expect(container.querySelector(".text-on-success")).toBeNull();
      expect(container.querySelector("svg.text-on-muted")).not.toBeNull();
    },
  );

  it("still draws the actions: a quiet day is when a card's note matters most", () => {
    // A product with stock in use outside the shelves raises no alert, and the
    // note that explains it lives in the actions. Dropping them on the quiet
    // line left the screen silent exactly in that case.
    renderCard({ items: [], actions: <p>Stock in use is not counted</p> });
    expect(screen.getByText("Stock in use is not counted")).toBeInTheDocument();
  });
});

describe("AttentionCard when the answer did not arrive", () => {
  it("never claims everything is under control", async () => {
    const onRetry = vi.fn();
    renderCard({
      items: [],
      unavailable: {
        message: "The numbers could not be loaded.",
        retryLabel: "Try again",
        onRetry,
      },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The numbers could not be loaded.",
    );
    expect(screen.queryByText("All under control")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("keeps the rows it does have beside the alert", () => {
    renderCard({
      unavailable: {
        message: "Part of the numbers could not be loaded.",
        retryLabel: "Try again",
        onRetry: () => {},
      },
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });
});

describe("AttentionCard when the reads were refused", () => {
  it("says the account cannot see this, with no retry", () => {
    renderCard({
      items: [],
      unavailable: {
        message: "The numbers could not be loaded.",
        retryLabel: "Try again",
        onRetry: vi.fn(),
        forbidden: true,
      },
    });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("You do not have access to this");
    expect(alert).toHaveTextContent("Ask an administrator");
    expect(alert).not.toHaveTextContent("could not be loaded");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByText("All under control")).toBeNull();
  });
});

describe("AttentionCard heading beside a failed source", () => {
  it("drops the count it cannot vouch for", () => {
    renderCard({
      unavailable: {
        message: "Part of the numbers could not be loaded.",
        retryLabel: "Try again",
        onRetry: () => {},
        partialLabel: "Needs attention",
      },
    });
    expect(screen.getByText("Needs attention")).toBeInTheDocument();
    expect(screen.queryByText("4 items need attention")).toBeNull();
  });
});

describe("AttentionCard — while the answer is on its way", () => {
  it("says neither 'all under control' nor 'needs attention' before it knows", () => {
    // The rows arrive empty before the requests do, and an empty list is
    // exactly what the quiet line is drawn from: without a loading state the
    // card announced a quiet day on every visit, then took it back.
    renderCard({ items: [], loading: true });
    expect(screen.queryByText("All under control")).toBeNull();
    expect(screen.queryByText("4 items need attention")).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("lets a failure through while the rest is still loading", () => {
    renderCard({
      items: [],
      loading: true,
      unavailable: {
        message: "Could not check",
        retryLabel: "Retry",
        onRetry: vi.fn(),
      },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Could not check");
  });
});

describe("AttentionCard in its compact strip", () => {
  function renderStrip(
    props: Partial<Parameters<typeof AttentionCard>[0]> = {},
  ) {
    return render(
      <MemoryRouter>
        <AttentionCard
          variant="strip"
          heading="Needs attention"
          chips={[
            {
              key: "all",
              count: 19,
              href: "/inventory/items?filter=needs-attention",
            },
            {
              key: "expired",
              count: 2,
              href: "/inventory/items?filter=expired",
            },
            {
              key: "expiring",
              count: 9,
              href: "/inventory/items?filter=expiring",
            },
            {
              key: "low",
              count: 8,
              href: "/inventory/items?filter=low-stock",
            },
          ]}
          summary="84 products in 6 places"
          quiet={quiet}
          {...props}
        />
      </MemoryRouter>,
    );
  }

  it("shows the total and one chip per cause, each linking to its filtered list", () => {
    const { container } = renderStrip();
    expect(
      screen.getByRole("heading", { name: "Needs attention" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "19 in total" })).toHaveAttribute(
      "href",
      "/inventory/items?filter=needs-attention",
    );
    expect(screen.getByRole("link", { name: "2 expired" })).toHaveAttribute(
      "href",
      "/inventory/items?filter=expired",
    );
    expect(screen.getByRole("link", { name: "9 expiring" })).toHaveAttribute(
      "href",
      "/inventory/items?filter=expiring",
    );
    expect(
      screen.getByRole("link", { name: "8 products low on stock" }),
    ).toHaveAttribute("href", "/inventory/items?filter=low-stock");
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(container.querySelector('[data-severity="expired"]')).toHaveClass(
      "bg-red-500",
    );
    expect(container.querySelector('[data-severity="expiring"]')).toHaveClass(
      "bg-amber-500",
    );
    expect(container.querySelector('[data-severity="low"]')).toHaveClass(
      "bg-blue-600",
    );
    expect(
      screen
        .getByRole("link", { name: "19 in total" })
        .querySelector("[data-severity]"),
    ).toBeNull();
  });

  it("leaves out a cause whose count is missing instead of reading it as zero", () => {
    renderStrip({
      chips: [
        {
          key: "all",
          count: 3,
          href: "/inventory/items?filter=needs-attention",
        },
        {
          key: "expired",
          count: undefined,
          href: "/inventory/items?filter=expired",
        },
        {
          key: "expiring",
          count: null,
          href: "/inventory/items?filter=expiring",
        },
        { key: "low", count: 2, href: "/inventory/items?filter=low-stock" },
      ],
    });
    expect(
      screen.getByRole("link", { name: "3 in total" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "2 products low on stock" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /expired/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /expiring/i })).toBeNull();
    expect(screen.queryByText(/0 expired/)).toBeNull();
  });

  it("collapses to a quiet one-liner with the actions at the right end", () => {
    renderStrip({
      chips: [
        {
          key: "all",
          count: 0,
          href: "/inventory/items?filter=needs-attention",
        },
        { key: "expired", count: 0, href: "/inventory/items?filter=expired" },
        { key: "expiring", count: 0, href: "/inventory/items?filter=expiring" },
        { key: "low", count: 0, href: "/inventory/items?filter=low-stock" },
      ],
      actions: <button type="button">Review what to reorder</button>,
    });
    expect(
      screen.getByRole("heading", { name: "All under control" }),
    ).toBeInTheDocument();
    expect(screen.getByText("84 products in 6 places")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Products" })).toHaveAttribute(
      "href",
      "/inventory/items",
    );
    expect(screen.queryByRole("link", { name: /in total/ })).toBeNull();
    expect(screen.queryByText("Needs attention")).toBeNull();
    const action = screen.getByRole("button", {
      name: "Review what to reorder",
    });
    const row = action.closest(".flex-wrap") as HTMLElement;
    expect(row.lastElementChild).toContainElement(action);
  });

  it("drops the action under the chips and the quiet line instead of squeezing them", () => {
    // A zero-basis group (`flex-1`) always fitted beside the action, so at
    // 390px the chips stood one per line and the quiet line ran one word per
    // line, and a `shrink-0` wrapper kept the slot's sentence from wrapping.
    // jsdom has no layout, so this pins the rule: each group wraps at its own
    // width, and the action may shrink.
    const action = <p>Every proposal is already on the list</p>;
    const { unmount } = renderStrip({ actions: action });
    const chips = screen.getByRole("link", { name: "2 expired" }).parentElement;
    expect(chips?.className).toContain("grow");
    expect(chips?.className).not.toContain("flex-1");
    const wrapper = screen.getByText(
      "Every proposal is already on the list",
    ).parentElement;
    expect(wrapper?.className).not.toContain("shrink-0");
    expect(wrapper?.className).toContain("min-w-0");
    unmount();

    renderStrip({
      chips: [{ key: "all", count: 0, href: "/inventory/items" }],
      actions: action,
    });
    const quietGroup = screen.getByRole("heading", {
      name: "All under control",
    }).parentElement?.parentElement;
    expect(quietGroup?.className).toContain("basis-48");
    expect(quietGroup?.className).not.toContain("flex-1");
    expect(
      screen.getByText("Every proposal is already on the list").parentElement
        ?.className,
    ).not.toContain("shrink-0");
  });

  it("holds its tongue while loading and keeps a failure visible", () => {
    const { unmount } = renderStrip({ loading: true });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText("Need attention")).toBeNull();
    expect(screen.queryByRole("link", { name: "2 expired" })).toBeNull();
    unmount();

    renderStrip({
      chips: [],
      unavailable: {
        message: "What needs attention could not be loaded.",
        retryLabel: "Try again",
        onRetry: vi.fn(),
      },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "What needs attention could not be loaded.",
    );
    expect(screen.queryByText("All under control")).toBeNull();
  });

  it("keeps the chips it has beside a partial failure and shows the partial heading", () => {
    renderStrip({
      unavailable: {
        message: "Part of the numbers could not be loaded.",
        retryLabel: "Try again",
        onRetry: () => {},
        partialLabel: "Needs attention",
      },
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Needs attention" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "2 expired" })).toBeInTheDocument();
  });
});

describe("AttentionCard in its compact form", () => {
  const renderCompact = (
    props: Partial<React.ComponentProps<typeof AttentionCard>> = {},
  ) =>
    render(
      <MemoryRouter>
        <AttentionCard
          variant="compact"
          heading="Needs attention"
          linkLabel="All (1203)"
          linkHref="/items?filter=needs-attention"
          chips={[
            { key: "expired", count: 999, href: "/items?filter=expired" },
            { key: "expiring", count: 0, href: "/items?filter=expiring" },
            { key: "low", count: 1, href: "/items?filter=low-stock" },
          ]}
          quiet={{ okText: "All under control" }}
          {...props}
        />
      </MemoryRouter>,
    );

  it("leads to the whole list and to each count above zero, and to no zero", () => {
    renderCompact();
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["All (1203)", "999 expired", "1 low"],
    );
  });

  it("is one line with no link when every count is zero", () => {
    renderCompact({ chips: [{ key: "low", count: 0, href: "/items" }] });
    expect(
      screen.getByRole("heading", { name: "All under control" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("calls nothing quiet while loading or after a failure", async () => {
    const onRetry = vi.fn();
    const { unmount } = renderCompact({ chips: [], loading: true });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText("All under control")).toBeNull();
    unmount();

    renderCompact({
      chips: [],
      unavailable: { message: "Not loaded.", retryLabel: "Try again", onRetry },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Not loaded.");
    expect(screen.queryByText("All under control")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
