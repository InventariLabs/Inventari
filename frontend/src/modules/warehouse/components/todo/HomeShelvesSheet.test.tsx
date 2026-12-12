import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { render, screen, waitFor } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { HomeShelvesSheet } from "./HomeShelvesSheet";
import { serveLocations } from "@/test/serveLocations";
import { SAME_NAMED_SHELVES } from "@/test/factories/sameNamedShelves";
import type { HomeShelfOffer } from "@/modules/warehouse/api/putaway";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const offer = (over: Partial<HomeShelfOffer>): HomeShelfOffer =>
  ({
    kind: "set",
    product_template_id: "p-1",
    product_name: "Flour",
    location_id: "l-1",
    location_name: "Cold Room",
    reason: null,
    ...over,
  }) as HomeShelfOffer;

const flour = offer({});
const rice = offer({
  product_template_id: "p-2",
  product_name: "Rice",
  location_id: "l-2",
  location_name: "Dry Store",
  kind: "change",
  usual_location_id: "l-9",
  usual_location_name: "Back Room",
});

describe("HomeShelvesSheet", () => {
  it("asks about every product of a receipt in one sheet", () => {
    render(<HomeShelvesSheet offers={[flour, rice]} onDone={vi.fn()} />);

    expect(
      screen.getByText(/Flour has no home location yet.*Cold Room/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Rice's home location is Back Room.*Dry Store/),
    ).toBeInTheDocument();
  });

  it("draws the answers at the same height as the close button beside them", () => {
    render(<HomeShelvesSheet offers={[flour]} onDone={vi.fn()} />);

    // `sm` is 32 px above `md:` while the sheet's Close button keeps the
    // 40 px default; a row of two sizes read as a mistake on a wide screen.
    for (const name of ["Yes, make it the home: Flour", "No: Flour"]) {
      expect(screen.getByRole("button", { name })).not.toHaveClass("md:h-8");
    }
    expect(screen.getByRole("button", { name: "No: Flour" })).toHaveClass(
      "md:h-10",
    );
  });

  it("names each product's shelf by its path, read once for the sheet", async () => {
    const requests = serveLocations(SAME_NAMED_SHELVES);
    const onShelf = { location_name: "Shelf A" };
    render(
      <HomeShelvesSheet
        offers={[
          { ...flour, ...onShelf, location_id: "shelf-1" },
          { ...rice, ...onShelf, location_id: "shelf-2" },
        ]}
        onDone={vi.fn()}
      />,
    );

    expect(
      await screen.findByText(
        /Flour has no home location yet.*Main Store › Room 1 › Shelf A/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Rice's home location is Back Room.*Main Store › Room 2 › Shelf A/,
      ),
    ).toBeInTheDocument();

    // An answered row leaves; the places already named are not read again.
    await userEvent.click(screen.getByRole("button", { name: "No: Flour" }));
    expect(
      screen.getByText(/Main Store › Room 2 › Shelf A/),
    ).toBeInTheDocument();
    // An earlier test's read may still be arriving; only these shelves count.
    expect(
      requests.filter((query) =>
        query.getAll("ids").some((id) => id.startsWith("shelf-")),
      ),
    ).toHaveLength(1);
  });

  it("makes the answered product's shelf its home and keeps asking about the rest", async () => {
    let written: unknown;
    server.use(
      http.put("/api/v1/warehouse/putaway/home-shelf", async ({ request }) => {
        written = await request.json();
        return HttpResponse.json({});
      }),
    );
    const onDone = vi.fn();
    render(<HomeShelvesSheet offers={[flour, rice]} onDone={onDone} />);

    await userEvent.click(
      screen.getByRole("button", { name: "Yes, make it the home: Flour" }),
    );

    await waitFor(() =>
      expect(screen.queryByText(/Flour has no home/)).not.toBeInTheDocument(),
    );
    expect(written).toEqual({
      product_template_id: "p-1",
      location_id: "l-1",
    });
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("Cold Room is now the home location of Flour"),
    );
    expect(screen.getByText(/Rice's home location is/)).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("closes itself when the last question is answered", async () => {
    const onDone = vi.fn();
    render(<HomeShelvesSheet offers={[flour]} onDone={onDone} />);

    await userEvent.click(screen.getByRole("button", { name: "No: Flour" }));

    expect(onDone).toHaveBeenCalled();
  });

  it("says why a shelf cannot be a home, without asking", () => {
    render(
      <HomeShelvesSheet
        offers={[offer({ kind: "refused", reason: "quarantine" })]}
        onDone={vi.fn()}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Cold Room is for goods set aside",
    );
    expect(screen.queryByRole("button", { name: /Yes/ })).toBeNull();
  });
});
