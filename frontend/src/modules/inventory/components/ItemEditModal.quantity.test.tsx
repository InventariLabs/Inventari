import { fireEvent, render, screen, waitFor } from "@/test/utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import ItemEditModal from "./ItemEditModal";

vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => ({ seed_profile: "equipment_wms" }),
}));

beforeEach(() => signInWith(["items:read", "items:write", "items:delete"]));
afterEach(() => signOut());

describe("ItemEditModal — the quantity of an existing warehouse product", () => {
  it("still asks for the quantity when an edit clears it", async () => {
    let sent = false;
    server.use(
      http.get("/api/v1/items/:id", () =>
        HttpResponse.json({
          id: "1",
          name: "Test Item",
          quantity: 10,
          location_id: "loc-1",
          added_date: new Date().toISOString(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      ),
      http.get("/api/v1/items/product-templates/:id", () =>
        HttpResponse.json({ id: "t1", name: "Test Item" }),
      ),
      http.put("/api/v1/items/:id", () => {
        sent = true;
        return HttpResponse.json({});
      }),
    );
    const onClose = vi.fn();
    render(<ItemEditModal itemId="1" onClose={onClose} />);
    await screen.findByDisplayValue(/Test Item/i);

    fireEvent.change(screen.getByLabelText("Quantity"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));

    expect(await screen.findByText("Required")).toBeInTheDocument();
    await waitFor(() => expect(sent).toBe(false));
    expect(onClose).not.toHaveBeenCalled();
  });
});
