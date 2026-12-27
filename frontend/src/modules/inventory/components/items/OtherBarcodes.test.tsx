import { render, screen, waitFor } from "@/test/utils";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { signInWith, signOut } from "@/test/auth";
import { server } from "@/test/mocks/server";
import ItemEditModal from "../ItemEditModal";

const profile = { seed_profile: "small_warehouse" };
vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => profile,
}));

vi.mock("../FieldRenderers/ScanCodeButton", () => ({
  ScanCodeButton: ({
    label,
    onCode,
  }: {
    label: string;
    onCode: (code: string) => void;
  }) => (
    <button type="button" onClick={() => onCode("5900000000031")}>
      {label}
    </button>
  ),
}));

const product = (template: object = {}) => ({
  id: "1",
  name: "Oat drink",
  quantity: 2,
  location_id: "loc-1",
  template_id: "t1",
  template: {
    id: "t1",
    name: "Oat drink",
    organization_id: "org",
    barcode: "5900000000017",
    extra_barcodes: ["5900000000024"],
    ...template,
  },
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
});

let saved: Record<string, unknown>[];

async function openForm(template?: object) {
  saved = [];
  const item = product(template);
  server.use(
    http.get("/api/v1/items/:id", () => HttpResponse.json(item)),
    http.get("/api/v1/items/product-templates/:id", () =>
      HttpResponse.json(item.template),
    ),
    http.put("/api/v1/items/:id", async ({ request }) => {
      saved.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json(item);
    }),
  );
  render(<ItemEditModal itemId="1" onClose={() => {}} />);
  await screen.findByDisplayValue("Oat drink");
  return userEvent.setup();
}

const field = () =>
  screen.findByLabelText("Other barcodes", { selector: "input" });

async function save(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(saved).toHaveLength(1));
  return saved[0].extra_barcodes;
}

beforeEach(() => {
  profile.seed_profile = "small_warehouse";
  signInWith(["items:read", "items:write"]);
});
afterEach(() => signOut());

describe("the further barcodes of a product", () => {
  it("saves a scanned one, a typed one and one still in the field", async () => {
    const user = await openForm();

    await user.click(
      await screen.findByRole("button", { name: "Scan another barcode" }),
    );
    // A barcode reader types the code and ends it with Enter.
    await user.type(await field(), "5900000000048{Enter}");
    expect(saved).toHaveLength(0);
    await user.type(await field(), "5900000000055");

    expect(await save(user)).toEqual([
      "5900000000024",
      "5900000000031",
      "5900000000048",
      "5900000000055",
    ]);
  });

  it("takes one off, and does not repeat a code the product has", async () => {
    const user = await openForm();

    await user.type(await field(), "5900000000017{Enter}");
    await user.click(
      screen.getByRole("button", { name: "Remove barcode 5900000000024" }),
    );

    expect(await field()).toHaveFocus();
    expect(await save(user)).toEqual([]);
  });

  it("stands beside the product code in a home's form too", async () => {
    profile.seed_profile = "food_home";
    const user = await openForm();

    await user.click(screen.getByRole("button", { name: /^More details/ }));

    expect(await field()).toBeVisible();
    expect(screen.getByText("5900000000024")).toBeVisible();
  });

  it("is not offered on a product of the shared catalogue", async () => {
    await openForm({ organization_id: null, extra_barcodes: [] });

    expect(await screen.findByDisplayValue("5900000000017")).toBeVisible();
    expect(screen.queryByLabelText("Other barcodes")).toBeNull();
  });

  it("is read, not changed, by an account that may only look", async () => {
    signInWith(["items:read"]);
    await openForm();

    expect(await screen.findByText("5900000000024")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Remove barcode/ })).toBeNull();
    expect(
      screen.queryByLabelText("Other barcodes", { selector: "input" }),
    ).toBeNull();
  });
});
