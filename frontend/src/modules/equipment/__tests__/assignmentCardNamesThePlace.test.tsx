import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { http, HttpResponse } from "msw";
import { AssignmentsTab } from "@/modules/equipment/components/AssetAssignmentsTab";
import { onePage } from "@/test/mocks/page";
import { buildItem } from "@/test/factories/item";

/**
 * A check-out that names a person and a place at once (the demo data has four
 * of them) names the place under the person, and the person's e-mail stays
 * visible even though a place is set.
 */

const item = buildItem({
  id: "item-1",
  name: "Dell Latitude 5540",
  metadata: { equipment: { equipment_status: "DEPLOYED" } },
});

const base = {
  id: "assignment-1",
  item_id: "item-1",
  item_name: "Dell Latitude 5540",
  checked_out_at: "2026-09-01T09:00:00Z",
  checked_in_at: null,
};

function serve(assignment: object) {
  server.use(
    http.get("/api/v1/equipment/assignments/item/item-1", () =>
      HttpResponse.json(onePage([assignment])),
    ),
    http.get("/api/v1/organizations/my", () =>
      HttpResponse.json({ timezone: "UTC" }),
    ),
  );
  render(
    <AssignmentsTab item={item} onCheckout={vi.fn()} onCheckin={vi.fn()} />,
  );
}

describe("AssignmentsTab — a person's check-out that also names a place", () => {
  it("prints the place beside the label and keeps the person's e-mail", async () => {
    serve({
      ...base,
      holder_name: "Ava Brennan",
      assigned_to_name: "Ava Brennan",
      assigned_to_email: "ava@example.com",
      checkout_location_id: "loc-1",
      checkout_location_name: "Front desk",
    });

    await screen.findByText("Ava Brennan");
    expect(screen.getByText("ava@example.com")).toBeInTheDocument();
    expect(screen.getByText("Location: Front desk")).toBeInTheDocument();
  });

  it("does not repeat the place under itself when the place is the holder", async () => {
    serve({
      ...base,
      holder_name: null,
      assigned_to_name: null,
      checkout_location_id: "loc-1",
      checkout_location_name: "Front desk",
    });

    await screen.findByText("Front desk");
    expect(screen.queryByText(/^Location/)).not.toBeInTheDocument();
  });
});

describe("AssignmentsTab — the note written at hand-out", () => {
  it("shows the note on the hand-out it belongs to", async () => {
    serve({
      ...base,
      holder_name: "Ava Brennan",
      assigned_to_name: "Ava Brennan",
      checkout_notes: "Charger and dock included",
    });

    expect(
      await screen.findByText("Notes: Charger and dock included"),
    ).toBeInTheDocument();
  });
});

describe("AssignmentsTab — the hand-over buttons", () => {
  it("draws the return with the icon the asset's header uses", async () => {
    serve({ ...base, holder_name: "Ava Brennan" });

    await screen.findByText("Ava Brennan");
    expect(
      screen.getByRole("button", { name: "Return" }).querySelector("svg"),
    ).toHaveClass("lucide-log-in");
  });
});
