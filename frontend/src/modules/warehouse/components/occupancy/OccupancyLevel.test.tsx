import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@/test/utils";
import { entry, shelfNode } from "@/test/factories/occupancy";
import { OccupancyRows } from "./OccupancyLevel";
import { VIRTUALISE_FROM } from "@/modules/shared/hooks/useWindowedRows";

// jsdom has no layout, so the virtualizer would see a window of zero height.
// Hand the list a window of rows 40..49 and check that is all it draws.
vi.mock("@tanstack/react-virtual", () => ({
  useWindowVirtualizer: ({ count }: { count: number }) => ({
    options: { scrollMargin: 0 },
    measureElement: () => undefined,
    getTotalSize: () => count * 64,
    getVirtualItems: () =>
      Array.from({ length: 10 }, (_, i) => ({
        index: 40 + i,
        start: (40 + i) * 64,
        end: (41 + i) * 64,
      })),
  }),
}));

const nodes = Array.from({ length: VIRTUALISE_FROM + 200 }, (_, i) =>
  shelfNode(`S${i}`, "Hall", 1, i, [entry("Rice", "10", "50")]),
);
const byId = new Map(nodes.map((node) => [node.location_id, node]));

describe("OccupancyRows", () => {
  it("draws only the rows in view of several hundred, with spacers for the rest", () => {
    const { container } = render(
      <OccupancyRows nodes={nodes} found={{ byId, hits: null }} />,
    );

    expect(screen.getAllByRole("link")).toHaveLength(10);
    expect(screen.getByText("S40")).toBeInTheDocument();
    expect(screen.queryByText("S0")).not.toBeInTheDocument();
    const spacers = container.querySelectorAll<HTMLElement>(
      'li[aria-hidden="true"]',
    );
    expect([...spacers].map((spacer) => spacer.style.height)).toEqual([
      `${40 * 64}px`,
      `${250 * 64}px`,
    ]);
  });

  it("draws every row of a short level, and names a row once with its fill", () => {
    render(<OccupancyRows nodes={nodes.slice(0, 20)} />);

    const rows = screen.getAllByRole("link");
    expect(rows).toHaveLength(20);
    expect(rows[0]).toHaveAccessibleName(
      /^S0\s*10\s*pcs\.? · Rice\s*20% full$/,
    );
    expect(within(rows[0]).getByText("20%")).toBeInTheDocument();
  });
});
