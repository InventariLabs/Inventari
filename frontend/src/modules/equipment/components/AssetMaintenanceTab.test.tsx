import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";

// The tab's network is not what this measures: the rows come back empty and
// the only question is whether the service state offers its way out.
vi.mock("@/modules/equipment/hooks/useEquipment", () => ({
  useItemMaintenanceLogs: () => ({
    data: [],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useDeleteMaintenanceLog: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "USD",
}));

import { render, screen } from "@/test/utils";
import { MaintenanceTab } from "./AssetMaintenanceTab";
import type { Item } from "@/types";
import { buildItem } from "@/test/factories/item";

function makeItem(status: string | null): Item {
  return buildItem({
    id: "asset-1",
    name: "ThinkPad T14s",
    quantity: "1",
    metadata: { equipment: { equipment_status: status } },
  });
}

describe("MaintenanceTab — the way out of service", () => {
  it("offers End maintenance on an asset that is in maintenance", async () => {
    const onEndService = vi.fn();
    render(
      <MaintenanceTab
        item={makeItem("MAINTENANCE")}
        onAdd={() => {}}
        onEndService={onEndService}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: /end maintenance/i }),
    );

    expect(onEndService).toHaveBeenCalledTimes(1);
  });

  it("keeps the offer off an asset that is not in maintenance", () => {
    render(
      <MaintenanceTab
        item={makeItem("AVAILABLE")}
        onAdd={() => {}}
        onEndService={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /end maintenance/i }),
    ).not.toBeInTheDocument();
  });

  it("does not offer a write to a reader", () => {
    render(
      <MaintenanceTab
        item={makeItem("MAINTENANCE")}
        onAdd={() => {}}
        onEndService={vi.fn()}
        canWrite={false}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /end maintenance/i }),
    ).not.toBeInTheDocument();
  });
});

describe("MaintenanceTab — an empty log on an asset in service", () => {
  it("says nothing is logged for the service, not that there are no records", async () => {
    render(
      <MaintenanceTab
        item={makeItem("MAINTENANCE")}
        onAdd={() => {}}
        onEndService={vi.fn()}
      />,
    );

    expect(
      await screen.findByText("Nothing logged for this maintenance yet"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No maintenance records"),
    ).not.toBeInTheDocument();
  });

  it("keeps the plain wording on an asset that is not in service", async () => {
    render(
      <MaintenanceTab
        item={makeItem("AVAILABLE")}
        onAdd={() => {}}
        onEndService={vi.fn()}
      />,
    );

    expect(
      await screen.findByText("No maintenance records"),
    ).toBeInTheDocument();
  });
});
