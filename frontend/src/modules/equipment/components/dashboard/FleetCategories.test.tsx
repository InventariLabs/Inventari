import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { render } from "@/test/utils";
import type { FleetCategoryRow } from "@/modules/equipment/hooks/useFleetComposition";
import { FleetCategories } from "./FleetCategories";

const segments = { warn: 0, issued: 0, service: 0, ok: 0 };
const row = (id: string, name: string, count: number): FleetCategoryRow => ({
  key: id,
  category: {
    id,
    name,
    code: null,
    icon: null,
  } as FleetCategoryRow["category"],
  count,
  segments,
});

function renderChips(rows: FleetCategoryRow[], retiredCount = 0) {
  return render(
    <FleetCategories
      rows={rows}
      isLoading={false}
      error={null}
      onRetry={vi.fn()}
      retiredCount={retiredCount}
    />,
  );
}

/**
 * Retired assets are deliberately out of the fleet (bucketFleet drops them),
 * so a register holding only retired assets has no chips. The empty copy does
 * not say "No assets in the register yet" — the register the retire dialog
 * promised the asset would remain in — while the asset list still shows it.
 * The fleet is the subject here, and the line says so.
 */
describe("FleetCategories — an empty fleet is not an empty register", () => {
  it("names the fleet, not the register, when nothing counts in it", () => {
    renderChips([]);

    expect(
      screen.getByText("The fleet has no assets yet."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/register/i)).not.toBeInTheDocument();
  });

  it("says the assets are retired when some are and none counts in the fleet", () => {
    renderChips([], 1);

    expect(
      screen.getByText(
        "Every asset on record is retired, so none is in the fleet.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/no assets yet/i)).not.toBeInTheDocument();
  });
});

describe("FleetCategories — the chips", () => {
  it("shows a dozen categories and sends the rest to the asset list", () => {
    renderChips(
      Array.from({ length: 14 }, (_, i) => row(`c${i}`, `Kind ${i}`, 14 - i)),
    );

    expect(screen.getAllByRole("link", { name: /^Kind / })).toHaveLength(12);
    expect(screen.queryByText("Kind 12")).toBeNull();
    expect(screen.getByRole("link", { name: /Assets/ })).toHaveAttribute(
      "href",
      "/equipment/assets",
    );
  });

  it("leaves assets without a category as a chip that opens nothing", () => {
    renderChips([
      row("c1", "Laptops", 3),
      { key: "none", category: null, count: 2, segments },
    ]);

    expect(screen.getByText("No category")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /No category/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Laptops/ })).toHaveTextContent(
      "3",
    );
  });
});
