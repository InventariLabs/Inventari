import { useState } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { renderRouted } from "@/test/utils";
import { mockPhoneViewport } from "@/test/viewport";
import CategoriesPage from "./CategoriesPage";

const category = (id: string, name: string, more: object = {}) => ({
  id,
  name,
  icon: "Package",
  group_label: "PANTRY",
  is_active: true,
  sort_order: 1,
  field_definitions: [],
  items_count: 0,
  ...more,
});

let removed: string[];
let updated: { id: string; body: unknown }[];

beforeEach(() => {
  removed = [];
  updated = [];
  mockPhoneViewport();
  signInWith(["categories:read", "categories:write"]);
  server.use(
    http.get("/api/v1/categories", () =>
      HttpResponse.json(
        onePage([
          category("cat-1", "Flour", { items_count: 7 }),
          category("cat-2", "Jars"),
          category("cat-3", "Old labels", { is_active: false }),
        ]),
      ),
    ),
    http.delete("/api/v1/categories/:id", ({ params }) => {
      removed.push(String(params.id));
      return new HttpResponse(null, { status: 204 });
    }),
    http.put("/api/v1/categories/:id", async ({ params, request }) => {
      updated.push({ id: String(params.id), body: await request.json() });
      return HttpResponse.json(category(String(params.id), "Old labels"));
    }),
  );
});
afterEach(signOut);

function Screen() {
  const [data, setHeader] = useState<PageHeaderData>({ title: "" });
  return (
    <PageHeaderContext.Provider value={{ data, setHeader }}>
      <header>{data.actions}</header>
      <CategoriesPage />
    </PageHeaderContext.Provider>
  );
}

const renderPage = () =>
  renderRouted(<Screen />, { address: "/inventory/categories" });

describe("The categories on a phone", () => {
  it("counts them over plain rows, whose number leads to the products", async () => {
    renderPage();

    const rows = within(
      await screen.findByTestId("category-phone-list"),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(screen.getByText("3 categories")).toBeInTheDocument();
    // Number and noun share one box, or the flex link draws them unspaced.
    expect(
      within(rows[0]).getByText(
        (_, element) =>
          element?.tagName === "SPAN" && element.textContent === "7 products",
      ),
    ).toBeInTheDocument();
    expect(within(rows[0]).getByRole("link")).toHaveAttribute(
      "href",
      "/inventory/items?category_id=cat-1",
    );
    expect(rows[2]).toHaveTextContent("Archived");
    expect(
      screen.queryByRole("button", { name: /delete|edit/i }),
    ).not.toBeInTheDocument();
  });

  it("deletes a category from the form its row opens", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Jars" }));
    await user.click(
      await screen.findByRole("button", { name: "Actions for Jars" }),
    );
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(removed).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(removed).toEqual(["cat-2"]));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("brings a retired category back from its form", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Old labels" }));
    await user.click(
      await screen.findByRole("button", { name: "Actions for Old labels" }),
    );
    await user.click(await screen.findByRole("button", { name: /Restore/ }));

    await waitFor(() =>
      expect(updated).toEqual([{ id: "cat-3", body: { is_active: true } }]),
    );
  });

  it("opens no form for an account that only reads", async () => {
    signInWith(["categories:read"]);
    renderPage();

    const list = within(await screen.findByTestId("category-phone-list"));
    expect(list.getByText("Jars")).toBeInTheDocument();
    expect(list.queryByRole("button")).not.toBeInTheDocument();
  });
});
