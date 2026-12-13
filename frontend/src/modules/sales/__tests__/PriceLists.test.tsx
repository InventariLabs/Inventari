import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";

import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { render, screen, waitFor } from "@/test/utils";
import { useFormGuardStore } from "@/store/formGuardStore";

import { PriceLists } from "../components/PriceLists";

const LIST = {
  id: "99999999-9999-4999-8999-999999999999",
  name: "Hurt -20%",
  rule_percent: "-20",
  currency: null,
  customer_ids: [],
  rows: [],
  version: 1,
};

beforeEach(() => {
  signInWith(["sales:read", "sales:write", "sales:manage"]);
  withModules("sales");
  server.use(
    http.get("/api/v1/sales/price-lists", () => HttpResponse.json(onePage([]))),
  );
});

afterEach(() => {
  signOut();
  useFormGuardStore.getState().setDirtyForm(null);
});

describe("the price lists panel", () => {
  it("shows the list the save answered with, even while the read lags", async () => {
    // The read that follows the save still answers with the page from before
    // it; the screen must not depend on that read to show the result.
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(onePage([])),
      ),
      http.post("/api/v1/sales/price-lists", () => HttpResponse.json(LIST)),
    );
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.type(await screen.findByLabelText("Name"), "Hurt -20%");
    await user.click(screen.getByRole("button", { name: "Add a list" }));

    expect(
      await screen.findByRole("button", {
        name: "Remove the list Hurt -20%",
      }),
    ).toBeInTheDocument();
  });

  it("names the price list, not the order, in the add-a-list leave question", async () => {
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.type(await screen.findByLabelText("Name"), "Hurt");
    await waitFor(() =>
      expect(useFormGuardStore.getState().dirtyForm).toBe(
        "The price list form",
      ),
    );
  });

  it("names the price list, not the order, in the add-a-row leave question", async () => {
    server.use(
      http.get("/api/v1/sales/price-lists", () =>
        HttpResponse.json(onePage([LIST])),
      ),
    );
    const user = userEvent.setup();
    render(<PriceLists canManage />);

    await user.type(await screen.findByLabelText("Net price"), "12.50");
    await waitFor(() =>
      expect(useFormGuardStore.getState().dirtyForm).toBe(
        "The price list form",
      ),
    );
  });
});
