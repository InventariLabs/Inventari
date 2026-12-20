import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { render } from "@/test/utils";
import { buildCategory } from "@/test/factories/category";
import { BasicInfoSection } from "../components/BasicInfoSection";
import type { EquipmentFormData } from "../pages/AddEquipmentPage";

vi.mock("@/module-sdk", () => ({
  LocationCombobox: () => null,
  ScanCameraPanel: () => null,
}));
vi.mock("@/modules/shared/components/LabelPickerInput", () => ({
  LabelPickerInput: () => null,
}));

const categories = [
  buildCategory({
    id: "laptop",
    name: "Laptop",
    field_definitions: [{ key: "ram_gb", type: "number", label: "RAM" }],
  }),
  buildCategory({ id: "tool", name: "Tool", field_definitions: [] }),
];

async function pickTool(dynamic: Record<string, string>) {
  const onSet = vi.fn();
  render(
    <BasicInfoSection
      form={{ category_id: "laptop", dynamic } as EquipmentFormData}
      equipmentCategories={categories}
      onSet={onSet}
      onShowAddLocation={vi.fn()}
    />,
  );
  await userEvent.selectOptions(
    screen.getByRole("combobox", { name: /category/i }),
    "tool",
  );
  return onSet;
}

describe("BasicInfoSection — correcting the category", () => {
  it("asks nothing when only the unit's own facts are filled in", async () => {
    const onSet = await pickTool({ serial_number: "SN-1", asset_tag: "I-7" });

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onSet).toHaveBeenCalledWith("category_id", "tool");
  });

  it("asks before a field of the old category is cleared", async () => {
    const onSet = await pickTool({ serial_number: "SN-1", ram_gb: "16" });

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(onSet).not.toHaveBeenCalled();
  });
});
