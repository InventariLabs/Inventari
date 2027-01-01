import { render, screen, fireEvent, within } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { mockPhoneViewport, mockWideViewport } from "@/test/viewport";
import Pagination, { PaginationArrows } from "./Pagination";

const base = {
  skip: 0,
  limit: 50,
  total: 608,
  onPrev: vi.fn(),
  onNext: vi.fn(),
};

const previous = () => screen.queryByRole("button", { name: "Previous page" });
const next = () => screen.getByRole("button", { name: "Next page" });

/** The range and total, which stand in one run of text. */
const says = (text: string) =>
  screen.getByText(
    (_, node) => node?.tagName === "SPAN" && node.textContent === text,
  );

describe("Pagination", () => {
  it("offers only the way on from the first page", () => {
    const onNext = vi.fn();
    render(<Pagination {...base} onNext={onNext} />);

    expect(says("1–50 of 608")).toBeInTheDocument();
    expect(previous()).toBeNull();
    fireEvent.click(next());
    expect(onNext).toHaveBeenCalledOnce();
  });

  it("offers both ways from a page in the middle", () => {
    const onPrev = vi.fn();
    render(<Pagination {...base} skip={50} onPrev={onPrev} />);

    expect(says("51–100 of 608")).toBeInTheDocument();
    expect(next()).toBeEnabled();
    fireEvent.click(previous()!);
    expect(onPrev).toHaveBeenCalledOnce();
  });

  it("keeps next in its place, disabled, on the last page", () => {
    render(<Pagination {...base} skip={600} />);

    expect(says("601–608 of 608")).toBeInTheDocument();
    expect(next()).toBeDisabled();
    expect(previous()).toBeEnabled();
  });

  it("puts next after previous, so it holds the right edge on every page", () => {
    const { rerender } = render(<Pagination {...base} />);
    const buttons = () =>
      screen.getAllByRole("button").map((button) => button.textContent);
    expect(buttons()).toEqual(["Next page"]);

    rerender(<Pagination {...base} skip={50} />);
    expect(buttons()).toEqual(["Previous page", "Next page"]);
  });

  it("hands the focus to next when previous goes away with the press", () => {
    render(<Pagination {...base} skip={50} />);

    previous()!.focus();
    fireEvent.click(previous()!);

    expect(next()).toHaveFocus();
  });

  it("draws nothing for a list that fits on one page", () => {
    const { container } = render(<Pagination {...base} total={50} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("draws nothing for an empty list", () => {
    const { container } = render(<Pagination {...base} total={0} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("draws nothing when no smaller page would split the rows", () => {
    const { container } = render(
      <Pagination {...base} total={20} onLimitChange={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps the choice in view when a larger page holds everything", () => {
    render(
      <Pagination {...base} limit={200} total={120} onLimitChange={vi.fn()} />,
    );

    expect(screen.getByRole("combobox")).toHaveValue("200");
    expect(next()).toBeDisabled();
    expect(previous()).toBeNull();
  });

  describe("rows per page", () => {
    it("is absent unless the caller can change it", () => {
      render(<Pagination {...base} />);
      expect(screen.queryByRole("combobox")).toBeNull();
    });

    it("says the choice in words and reports the one made", () => {
      const onLimitChange = vi.fn();
      render(<Pagination {...base} onLimitChange={onLimitChange} />);

      expect(
        screen.getByRole("option", { name: "100 per page" }),
      ).toBeInTheDocument();
      fireEvent.change(screen.getByRole("combobox"), {
        target: { value: "100" },
      });

      expect(onLimitChange).toHaveBeenCalledWith(100);
    });

    it("offers the current size even when it is not one of the presets", () => {
      render(<Pagination {...base} limit={30} onLimitChange={vi.fn()} />);
      expect(screen.getByRole("combobox")).toHaveValue("30");
    });
  });

  describe("on a phone", () => {
    it("shows the range and two arrows, with no choice of page size", () => {
      mockPhoneViewport();
      render(<Pagination {...base} onLimitChange={vi.fn()} />);

      expect(says("1–50 of 608")).toBeInTheDocument();
      expect(screen.queryByRole("combobox")).toBeNull();
      // Both arrows stand on every page, and neither carries words.
      expect(previous()).toBeDisabled();
      expect(next()).toBeEnabled();
      expect(next()).toHaveTextContent("");
    });

    it("draws nothing for one page, whatever size was chosen", () => {
      mockPhoneViewport();
      const { container } = render(
        <Pagination
          {...base}
          limit={200}
          total={120}
          onLimitChange={vi.fn()}
        />,
      );
      expect(container).toBeEmptyDOMElement();
    });
  });

  describe("a list that stopped counting", () => {
    const capped = { ...base, total: 10000, totalCapped: true };

    it("says there are more than it counted", () => {
      render(<Pagination {...capped} />);
      expect(says("1–50 of more than 10,000")).toBeInTheDocument();
    });

    it("keeps next open on the last page it counted", () => {
      render(<Pagination {...capped} skip={9950} />);
      expect(next()).toBeEnabled();
    });

    it("closes next on a list that counted to its end", () => {
      render(<Pagination {...base} total={10000} skip={9950} />);
      expect(next()).toBeDisabled();
    });
  });

  describe("a list that knows only next", () => {
    it("draws nothing on a first page with none after it", () => {
      const { container } = render(
        <Pagination
          {...base}
          total={20}
          keyset={{ rows: 20, hasNext: false }}
        />,
      );
      expect(container).toBeEmptyDOMElement();
    });

    // The journal counts once, on its first page, and every later page
    // carries that number: with a cap of 50, page two still says 50.
    const journal = { ...base, total: 50, totalCapped: true, skip: 50 };

    it("names the rows it shows, not a range that runs backwards", () => {
      render(<Pagination {...journal} keyset={{ rows: 50, hasNext: true }} />);

      expect(says("51–100 of more than 100")).toBeInTheDocument();
      expect(next()).toBeEnabled();
    });

    it("ends where the cursor ends, with the count it walked", () => {
      render(<Pagination {...journal} keyset={{ rows: 20, hasNext: false }} />);

      expect(says("51–70 of 70")).toBeInTheDocument();
      expect(next()).toBeDisabled();
    });

    it("closes next on a counted page with no cursor after it", () => {
      render(
        <Pagination
          {...base}
          total={120}
          skip={50}
          keyset={{ rows: 50, hasNext: false }}
        />,
      );
      expect(next()).toBeDisabled();
    });
  });
});

describe("PaginationArrows, beside a list's count", () => {
  const wide = () => mockWideViewport("(min-width: 1280px)");

  it("shows the page's range and two named arrows on a wide window", () => {
    wide();
    const onNext = vi.fn();
    render(<PaginationArrows {...base} skip={50} onNext={onNext} />);

    const pair = within(
      screen.getByRole("group", { name: "Pages, above the list" }),
    );
    expect(pair.getByText("51–100")).toBeInTheDocument();
    expect(pair.getByRole("button", { name: "Previous page" })).toBeEnabled();
    fireEvent.click(pair.getByRole("button", { name: "Next page" }));
    expect(onNext).toHaveBeenCalledOnce();
  });

  it("is absent on a narrower window", () => {
    const { container } = render(<PaginationArrows {...base} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("is absent when there is one page, whatever size was chosen", () => {
    wide();
    const { container } = render(
      <PaginationArrows {...base} limit={200} total={120} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Pagination — rows the list keeps back", () => {
  const bar = (hidden?: number) => (
    <Pagination
      skip={0}
      limit={24}
      total={33}
      hidden={hidden}
      onPrev={() => {}}
      onNext={() => {}}
    />
  );

  it("says beside the total how many it leaves out", () => {
    render(bar(8));
    expect(says("1–24 of 33 · 8 hidden")).toBeInTheDocument();
  });

  it("says nothing when it leaves none out", () => {
    render(bar(0));
    expect(screen.queryByText(/hidden/)).toBeNull();
  });
});
