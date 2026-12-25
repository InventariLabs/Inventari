import type { ReactNode } from "react";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { renderRouted } from "@/test/utils";
import type { Campaign } from "@/modules/equipment/api/equipment_campaigns";
import type { MyAsset } from "@/modules/equipment/api/equipment_assets";
import type { EquipmentModel } from "@/modules/equipment/api/equipment";
import type { DocumentTemplate } from "@/modules/shared/lib/templates";
import { TemplatePhoneRow } from "@/modules/shared/components/TemplatePhoneRow";
import type { CategoryDTO, StorageLocationSummary } from "@/types";
import { CampaignPhoneRow } from "../components/CampaignPhoneRow";
import { CategoryPhoneRow } from "../components/CategoryPhoneRow";
import { LocationPhoneRow } from "../components/LocationPhoneRow";
import { ModelPhoneRow } from "../components/ModelPhoneRow";
import { MyAssetPhoneRow } from "../components/MyAssetPhoneRow";

beforeEach(() => {
  signInWith(["equipment:read", "equipment:write"]);
  server.use(
    http.get("/api/v1/categories", () => HttpResponse.json(onePage([]))),
  );
});
afterEach(signOut);

const renderRow = (row: ReactNode) => renderRouted(<ul>{row}</ul>);

const openMenu = async (name: string) => {
  await userEvent.click(
    screen.getByRole("button", { name: `Actions for ${name}` }),
  );
  return screen.findByRole("dialog");
};

describe("LocationPhoneRow", () => {
  const row = (
    location: Partial<StorageLocationSummary>,
    onDelete = vi.fn(),
  ) => (
    <LocationPhoneRow
      location={
        {
          id: "loc-1",
          name: "Server room",
          full_path: "Warsaw office / Server room",
          ...location,
        } as StorageLocationSummary
      }
      canWrite
      isDeletePending={false}
      isArchivePending={false}
      onEdit={vi.fn()}
      onArchive={vi.fn()}
      onDelete={onDelete}
    />
  );

  it("leads to its assets and says why it cannot be deleted", async () => {
    const onDelete = vi.fn();
    renderRow(
      row(
        { items_count: 2, subtree_items_count: 5, total_items_count: 3 },
        onDelete,
      ),
    );
    expect(screen.getByRole("link", { name: "Server room" })).toHaveAttribute(
      "href",
      "/equipment/assets?location=loc-1",
    );
    const line = screen.getByTestId("location-row");
    expect(line).toHaveTextContent("Warsaw office / Server room");
    expect(line).toHaveTextContent("2 here · 5 with the locations inside");
    expect(line).toHaveTextContent("3 records here in total");

    const menu = await openMenu("Server room");
    expect(menu).toHaveTextContent(
      "Cannot delete: 3 records are standing here. Move them first.",
    );
    expect(menu).not.toHaveTextContent("Archive");
    await userEvent.click(within(menu).getByText("Delete"));
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("has a plain name and no empty count when nothing stands there", async () => {
    renderRow(row({ items_count: 0 }));
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByTestId("location-row")).not.toHaveTextContent("0");
    expect(await openMenu("Server room")).toHaveTextContent("Archive");
  });
});

describe("CategoryPhoneRow", () => {
  const row = (category: Partial<CategoryDTO>, fieldCount: number) => (
    <CategoryPhoneRow
      category={{ id: "c1", name: "Laptop", ...category } as CategoryDTO}
      label="Laptop"
      fieldCount={fieldCount}
      canWrite
      isDeletePending={false}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
    />
  );

  it("counts what it holds, and says nothing of what it lacks", () => {
    const { unmount } = renderRow(row({ items_count: 4 }, 2));
    expect(screen.getByRole("listitem")).toHaveTextContent("Fields: 2");
    expect(screen.getByRole("listitem")).toHaveTextContent("4Assets");
    unmount();

    renderRow(row({ items_count: 0 }, 0));
    expect(screen.getByRole("listitem")).not.toHaveTextContent(/\d/);
  });
});

describe("MyAssetPhoneRow", () => {
  const asset = {
    assignment_id: "a1",
    item_id: "i1",
    item_name: "ThinkPad",
    serial_number: "PF1",
    checked_out_at: "2026-01-02T10:00:00Z",
    expected_return_at: "2026-01-10T10:00:00Z",
    equipment_status: "DEPLOYED",
  } as MyAsset;

  it("names a late return, and the state only when it is another one", () => {
    const { unmount } = renderRow(<MyAssetPhoneRow asset={asset} />);
    expect(screen.getByText(/Overdue/)).toHaveClass("text-on-danger");
    expect(screen.queryByText("Checked Out")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    unmount();

    renderRow(
      <MyAssetPhoneRow asset={{ ...asset, equipment_status: "MAINTENANCE" }} />,
    );
    expect(document.querySelector("[data-slot=badge]")).not.toBeNull();
  });
});

describe("CampaignPhoneRow", () => {
  const row = (status: string) => (
    <CampaignPhoneRow
      campaign={
        {
          id: "k1",
          name: "Autumn check",
          status,
          deadline: "2026-02-01T10:00:00Z",
        } as Campaign
      }
      statusBadge={status}
      canWrite
      isLaunching={false}
      isDeletePending={false}
      isCompletePending={false}
      isCancelPending={false}
      onLaunch={vi.fn()}
      onDelete={vi.fn()}
      onComplete={vi.fn()}
      onCallOff={vi.fn()}
    />
  );

  it.each([
    ["DRAFT", ["Launch", "Delete"]],
    ["ACTIVE", ["Complete", "Call off"]],
  ])("offers what a %s attestation allows", async (status, names) => {
    renderRow(row(status));
    const menu = await openMenu("Autumn check");
    expect(
      within(menu)
        .getAllByRole("button")
        .map((item) => item.textContent),
    ).toEqual(names);
  });

  it("has no menu once closed", () => {
    renderRow(row("COMPLETED"));
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/equipment/campaigns/k1",
    );
  });
});

describe("TemplatePhoneRow", () => {
  const template = {
    id: "t1",
    name: "Handover",
    document_type: "CHECKOUT",
    is_default: true,
    source_modified: true,
    source_outdated: true,
  } as DocumentTemplate;

  it("keeps every action of the card in its menu, and edits on a tap", async () => {
    const onEdit = vi.fn();
    renderRow(
      <TemplatePhoneRow
        template={template}
        typeLabels={{ CHECKOUT: "Checkout", CHECKIN: "Check-in" }}
        onEdit={onEdit}
        onDelete={vi.fn()}
        onExport={vi.fn()}
        onReset={vi.fn()}
        onRefreshCopy={vi.fn()}
      />,
    );
    expect(screen.getByTestId("template-modified-badge")).toBeInTheDocument();
    expect(screen.getByTestId("template-outdated-note")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Handover" }));
    expect(onEdit).toHaveBeenCalledWith(template);
    const menu = await openMenu("Handover");
    expect(within(menu).getAllByRole("button")).toHaveLength(5);
  });

  it("is a record to read without the right to write", () => {
    renderRow(
      <TemplatePhoneRow
        template={template}
        typeLabels={{}}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        readOnly
      />,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

const MODEL: EquipmentModel = {
  id: "m1",
  name: "OptiPlex 7010",
  brand: "Dell",
  image_url: null,
  description: null,
  category_id: null,
  category_name: null,
  equipment_meta: { model: "D09" },
};

describe("ModelPhoneRow", () => {
  it("names the model once with its brand and its number", async () => {
    renderRow(
      <ModelPhoneRow
        model={MODEL}
        onEdit={vi.fn()}
        onClone={vi.fn()}
        onDelete={vi.fn()}
        isClonePending={false}
        isDeletePending={false}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Dell OptiPlex 7010" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("model-card")).toHaveTextContent("D09");
    expect(await openMenu("OptiPlex 7010")).toHaveTextContent("Clone");
  });
});
