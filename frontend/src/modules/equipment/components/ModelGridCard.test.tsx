import { render, screen } from "@/test/utils";
import { describe, it, expect, vi } from "vitest";
import { ModelGridCard } from "./ModelGridCard";
import type { EquipmentModel } from "@/modules/equipment/api/equipment";

const model: EquipmentModel = {
  id: "model-1",
  name: "Latitude 5540",
  brand: "Dell",
  image_url: null,
  description: null,
  category_id: null,
  category_name: null,
  equipment_meta: { model: "P104F" },
};

function renderCard(shown: EquipmentModel) {
  render(
    <ModelGridCard
      model={shown}
      onEdit={vi.fn()}
      onClone={vi.fn()}
      onDelete={vi.fn()}
      isClonePending={false}
      isDeletePending={false}
    />,
  );
}

describe("ModelGridCard", () => {
  it("shows the model number", () => {
    renderCard(model);

    expect(screen.getByText("Model number: P104F")).toBeInTheDocument();
  });

  it("says nothing of a number the model does not have", () => {
    renderCard({ ...model, equipment_meta: {} });

    expect(screen.queryByText(/Model number/)).not.toBeInTheDocument();
  });
});
