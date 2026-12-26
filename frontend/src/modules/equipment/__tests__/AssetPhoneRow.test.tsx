import type * as React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import { AssetPhoneRow } from "../components/AssetPhoneRow";
import { formatDate } from "@/utils/helpers";
import type { EquipmentAssetItem } from "../api/equipment_assets";

function makeItem(
  overrides: Partial<EquipmentAssetItem> = {},
): EquipmentAssetItem {
  return {
    id: "i1",
    name: "ThinkPad X1",
    location_id: "loc-1",
    category_id: "cat-1",
    quantity: 1,
    added_date: "2024-01-01",
    created_at: "2024-01-01",
    updated_at: "2024-01-01",
    image_url: null,
    location_name: null,
    holder_name: null,
    holder_kind: null,
    ...overrides,
  } as EquipmentAssetItem;
}

const renderRow = (
  item: EquipmentAssetItem,
  props: Partial<React.ComponentProps<typeof AssetPhoneRow>> = {},
) =>
  render(
    <MemoryRouter>
      <ul>
        <AssetPhoneRow
          item={item}
          selecting={false}
          isSelected={false}
          onToggleSelect={vi.fn()}
          image={
            item.image_url ? { url: item.image_url, fromModel: false } : null
          }
          locationName={item.location_name ?? null}
          showWarranty={false}
          {...props}
        />
      </ul>
    </MemoryRouter>,
  );

describe("AssetPhoneRow", () => {
  it("shows the asset's picture, and nothing in its place without one", () => {
    const { container, unmount } = renderRow(
      makeItem({ image_url: "/uploads/items/i1/cover.png" }),
    );
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/uploads/items/i1/cover.png",
    );
    unmount();

    const { container: plain } = renderRow(makeItem());
    expect(plain.querySelector("img")).toBeNull();
    expect(plain.querySelector("svg")).toBeNull();
  });

  it("says its number and its place", () => {
    renderRow(
      makeItem({
        location_name: "Server Room",
        metadata: { equipment: { serial_number: "PF1", asset_tag: "7" } },
      }),
    );
    expect(screen.getByTestId("asset-card")).toHaveTextContent(
      "PF1 · Server Room",
    );
  });

  it("falls back to the asset tag", () => {
    renderRow(makeItem({ metadata: { equipment: { asset_tag: "7" } } }));
    expect(screen.getByText("#7")).toBeInTheDocument();
  });

  it("says who has it instead of the place it was taken from", () => {
    renderRow(
      makeItem({
        location_name: "Server Room",
        holder_name: "Alice Nowak",
        holder_kind: "person",
      }),
    );
    expect(screen.getByText("Held by Alice Nowak")).toBeInTheDocument();
    expect(screen.queryByText("Server Room")).not.toBeInTheDocument();
  });

  it("names a placed asset's place once, as its location", () => {
    renderRow(
      makeItem({
        location_name: "Server Rack A",
        holder_name: "Server Rack A",
        holder_kind: "location",
      }),
    );
    expect(screen.getAllByText(/Server Rack A/)).toHaveLength(1);
    expect(screen.queryByText(/Held by/)).not.toBeInTheDocument();
  });

  it.each([
    [-10, "Expired"],
    [10, "Expiring"],
    [120, "Active"],
  ])(
    "says the warranty where the list is in its order, %i days out",
    (days, state) => {
      const d = new Date();
      d.setDate(d.getDate() + days);
      const day = d.toLocaleDateString("sv");
      const item = makeItem({
        metadata: { equipment: { warranty_until: day } },
      });
      const { unmount } = renderRow(item);
      expect(
        screen.queryByTestId("asset-card-warranty"),
      ).not.toBeInTheDocument();
      unmount();

      renderRow(item, { showWarranty: true });
      const line = screen.getByTestId("asset-card-warranty");
      expect(line).toHaveTextContent(state);
      expect(line).toHaveTextContent(formatDate(day));
    },
  );

  it("offers the asset as one real link to its record, with no checkbox", () => {
    renderRow(makeItem());
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "ThinkPad X1" })).toHaveAttribute(
      "href",
      "/equipment/i1",
    );
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("ticks instead of opening while the list selects", async () => {
    const user = userEvent.setup();
    const onToggleSelect = vi.fn();
    renderRow(makeItem(), { selecting: true, onToggleSelect });

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /select asset/i }));
    await user.click(screen.getByRole("button", { name: "ThinkPad X1" }));
    expect(onToggleSelect.mock.calls).toEqual([["i1"], ["i1"]]);
  });
});
