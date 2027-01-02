/** Asking the warehouse for goods, and following what was asked. */
import { useState, type ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { signInWith, signOut } from "@/test/auth";
import { server } from "@/test/mocks/server";
import { renderRouted, screen, waitFor, within } from "@/test/utils";
import type { GoodsRequest } from "@/modules/warehouse/api/requests";
import RequestsPage from "./RequestsPage";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function Host({ children }: { children: ReactNode }) {
  const [data, setData] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      {data.actions}
      {children}
    </PageHeaderContext.Provider>
  );
}

function request(over: Partial<GoodsRequest>): GoodsRequest {
  return {
    id: "r1",
    number: null,
    state: "waiting",
    purpose: null,
    needed_by: null,
    rejection_reason: null,
    created_at: "2026-12-01T10:00:00Z",
    lines: [
      {
        name: "Copy paper",
        quantity: "5",
        issued_quantity: null,
        missing_quantity: null,
        uom_symbol: "pcs",
      },
    ],
    ...over,
  };
}

let asked: GoodsRequest[] = [];
let sent: unknown[] = [];

afterEach(signOut);

beforeEach(() => {
  signInWith(["warehouse:request"]);
  asked = [];
  sent = [];
  server.use(
    http.get("/api/v1/warehouse/requests", () =>
      HttpResponse.json({
        items: asked,
        total: asked.length,
        offset: 0,
        limit: 20,
      }),
    ),
    http.get("/api/v1/warehouse/requests/products", () =>
      HttpResponse.json({
        items: [
          {
            product_template_id: "p1",
            name: "Copy paper",
            sku: null,
            uom_symbol: "pcs",
            on_hand: "3",
          },
        ],
        total: 1,
        offset: 0,
        limit: 20,
      }),
    ),
    http.post("/api/v1/warehouse/requests", async ({ request: call }) => {
      sent.push(await call.json());
      return HttpResponse.json(request({}), { status: 201 });
    }),
  );
});

function show() {
  return renderRouted(
    <Host>
      <RequestsPage />
    </Host>,
  );
}

describe("RequestsPage", () => {
  it("says where each request stands, and why one was turned down", async () => {
    asked = [
      request({ id: "a", state: "waiting_approval" }),
      request({
        id: "b",
        state: "rejected",
        rejection_reason: "Not this month",
      }),
      request({
        id: "c",
        state: "partly_issued",
        lines: [
          {
            name: "Toner",
            quantity: "8",
            issued_quantity: "5",
            missing_quantity: "3",
            uom_symbol: "pcs",
          },
          {
            name: "Ink",
            quantity: "0",
            issued_quantity: "2",
            missing_quantity: "0",
            uom_symbol: "pcs",
          },
        ],
      }),
    ];
    show();

    const [waiting, rejected, issued] =
      await screen.findAllByTestId("goods-request");
    expect(waiting).toHaveTextContent("Waiting for approval");
    expect(rejected).toHaveTextContent("Rejected");
    expect(rejected).toHaveTextContent("Not this month");
    expect(issued).toHaveTextContent("Partly issued");
    expect(issued).toHaveTextContent(
      "TonerAsked for 8 pcs. · issued 5 pcs. · not issued 3 pcs.",
    );
    expect(issued).toHaveTextContent("Ink · 2 pcs. (added by the warehouse)");
  });

  it("shows what is on hand before asking, and sends more than that", async () => {
    const user = userEvent.setup();
    show();
    await screen.findByText("No requests yet");

    await user.click(
      screen.getAllByRole("button", { name: /Ask for goods/ })[0],
    );
    const sheet = await screen.findByRole("dialog");
    await user.type(
      within(sheet).getByRole("combobox", { name: /Product/ }),
      "paper",
    );
    const option = await screen.findByRole("option");
    expect(option).toHaveTextContent(/On hand: 3/);
    await user.click(option);

    const quantity = within(sheet).getByLabelText(/Quantity/);
    expect(quantity).toHaveFocus();
    await user.type(quantity, "8");
    expect(sheet).toHaveTextContent("More than is on hand");
    await user.type(
      within(sheet).getByRole("textbox", { name: /What it is for/ }),
      "Training day",
    );
    await user.click(
      within(sheet).getByRole("button", { name: "Send request" }),
    );

    await waitFor(() =>
      expect(sent).toEqual([
        {
          lines: [{ product_template_id: "p1", quantity: "8" }],
          purpose: "Training day",
          needed_by: null,
        },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("sends nothing until a product and its quantity are given", async () => {
    const user = userEvent.setup();
    show();
    await screen.findByText("No requests yet");
    await user.click(
      screen.getAllByRole("button", { name: /Ask for goods/ })[0],
    );
    const sheet = await screen.findByRole("dialog");
    const send = within(sheet).getByRole("button", { name: "Send request" });

    await user.click(send);
    expect(sheet).toHaveTextContent("Add at least one product");

    await user.type(
      within(sheet).getByRole("combobox", { name: /Product/ }),
      "paper",
    );
    await user.click(await screen.findByRole("option"));
    expect(sheet).not.toHaveTextContent("Enter how many you need");

    await user.click(send);
    expect(sheet).toHaveTextContent("Enter how many you need");
    expect(sent).toEqual([]);
  });

  it("flags an empty quantity only on the lines a send has found", async () => {
    server.use(
      http.get("/api/v1/warehouse/requests/products", () =>
        HttpResponse.json({
          items: ["Copy paper", "Photo paper"].map((name) => ({
            product_template_id: name,
            name,
            sku: null,
            uom_symbol: "pcs",
            on_hand: "3",
          })),
          total: 2,
          offset: 0,
          limit: 20,
        }),
      ),
    );
    const user = userEvent.setup();
    show();
    await screen.findByText("No requests yet");
    await user.click(
      screen.getAllByRole("button", { name: /Ask for goods/ })[0],
    );
    const sheet = await screen.findByRole("dialog");
    const pick = async (text: string, name: RegExp) => {
      await user.type(
        within(sheet).getByRole("combobox", { name: /Product/ }),
        text,
      );
      await user.click(await screen.findByRole("option", { name }));
    };

    await pick("copy", /Copy paper/);
    await user.click(
      within(sheet).getByRole("button", { name: "Send request" }),
    );
    await pick("photo", /Photo paper/);

    const [copy, photo] = within(sheet).getAllByRole("listitem");
    expect(copy).toHaveTextContent("Enter how many you need");
    expect(photo).not.toHaveTextContent("Enter how many you need");
  });
});
