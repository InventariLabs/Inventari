import { render, screen, waitFor } from "@/test/utils";
import userEvent from "@testing-library/user-event";
import { addDays, format } from "date-fns";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { computeFieldDefinitions } from "@/modules/inventory/hooks/computeFieldDefinitions";
import ItemEditModal from "../ItemEditModal";
import ProductFormContent from "./ProductFormContent";

const activeProfile = { seed_profile: "food_home" };
vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => activeProfile,
}));

const bacon = {
  id: "1",
  name: "Smoked bacon",
  quantity: 0.5,
  location_id: "loc-1",
  category_id: "cured",
  expiry_date: format(addDays(new Date(), 5), "yyyy-MM-dd"),
  template_id: "t1",
  template: {
    id: "t1",
    name: "Smoked bacon",
    organization_id: "org",
    shelf_life_days: 14,
    opened_shelf_life_days: 5,
  },
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};

function withCategory(fields: object[] = []) {
  server.use(
    http.get("/api/v1/items/:id", () => HttpResponse.json(bacon)),
    http.get("/api/v1/items/product-templates/:id", () =>
      HttpResponse.json(bacon.template),
    ),
    http.get("/api/v1/categories", () =>
      HttpResponse.json(
        onePage([
          {
            id: "cured",
            name: "Cured meat",
            sort_order: 1,
            field_definitions: fields,
          },
        ]),
      ),
    ),
  );
}

async function openForm(props: { openAtExpiry?: boolean } = {}) {
  render(<ItemEditModal itemId="1" onClose={() => {}} {...props} />);
  await screen.findByDisplayValue("Smoked bacon");
  return userEvent.setup();
}

const more = () => screen.getByRole("button", { name: /^More details/ });
const hidden = (label: string) =>
  screen.getByLabelText(label, { selector: "input" }).closest("[hidden]");

beforeEach(() => {
  activeProfile.seed_profile = "food_home";
  signInWith(["items:read", "items:write", "items:delete"]);
  withCategory();
});
afterEach(() => signOut());

describe("the product form of a home", () => {
  it("asks about the product and keeps the rest under More details", async () => {
    const user = await openForm();

    expect(screen.getByLabelText("Usually keeps for")).toHaveValue(14);
    expect(screen.getByText("Counted in")).toBeVisible();
    expect(more()).toHaveAttribute("aria-expanded", "false");
    expect(hidden("Own symbol")).not.toBeNull();
    expect(hidden("Once opened")).not.toBeNull();

    await user.click(more());

    expect(hidden("Own symbol")).toBeNull();
    expect(screen.getByLabelText("Once opened")).toHaveValue(5);
    expect(screen.queryByText("Which stock leaves first")).toBeNull();
  });

  it("says a new product's price is what it cost to buy", () => {
    render(
      <ProductFormContent
        formData={{ name: "" }}
        onChange={vi.fn()}
        errors={{}}
        fieldDefinitions={computeFieldDefinitions({
          selectedCategory: undefined,
          selectedStorage: undefined,
          uomCategoryName: null,
        })}
      />,
    );

    expect(
      screen.getByRole("spinbutton", { name: "Purchase price (optional)" }),
    ).toBeVisible();
  });

  it("opens the fold for a link that asks about the date", async () => {
    await openForm({ openAtExpiry: true });

    expect(more()).toHaveAttribute("aria-expanded", "true");
  });

  it("opens the fold when a save is refused inside it", async () => {
    withCategory([
      {
        key: "producer",
        type: "text",
        label: "Producer",
        visible: true,
        required: true,
      },
    ]);
    const user = await openForm();
    await screen.findByText("Producer");

    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(more()).toHaveAttribute("aria-expanded", "true"),
    );
  });

  it("does not say More details holds once opened for what is not food", async () => {
    server.use(
      http.get("/api/v1/items/:id", () =>
        HttpResponse.json({
          ...bacon,
          expiry_date: null,
          template: {
            ...bacon.template,
            shelf_life_days: null,
            opened_shelf_life_days: null,
          },
        }),
      ),
      http.get("/api/v1/categories", () =>
        HttpResponse.json(
          onePage([
            {
              id: "cured",
              name: "Tools",
              context_tag: "equipment",
              sort_order: 1,
              field_definitions: [],
            },
          ]),
        ),
      ),
    );
    await openForm();

    await waitFor(() => expect(more()).not.toHaveTextContent("once opened"));
    expect(screen.queryByLabelText("Once opened")).toBeNull();
    expect(screen.queryByLabelText("Usually keeps for")).toBeNull();
  });

  it("leaves a business its form as it was", async () => {
    activeProfile.seed_profile = "clean_core";
    await openForm();

    expect(screen.queryByRole("button", { name: /^More details/ })).toBeNull();
    expect(screen.getByText("Which stock leaves first")).toBeVisible();
  });
});
