import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { tFor } from "@/test/mocks/i18n";
import { onePage } from "@/test/mocks/page";
import { withModules } from "@/test/moduleList";
import { renderWithProviders } from "@/test/utils";

import BlocksPage from "../pages/BlocksPage";
import RentalsSettingsPage from "../pages/RentalsSettingsPage";

vi.mock("@/hooks/useModulePageHeader", () => ({
  useModulePageHeader: () => ({ setHeader: vi.fn() }),
}));

const t = tFor("rentals");
const down = () => new HttpResponse(null, { status: 500 });
const models = [{ model: "Projektor 4K", total_units: 3 }];

beforeEach(() => {
  signInWith(["rentals:read", "rentals:write"]);
  withModules("rentals");
  server.use(
    http.get("/api/v1/rentals/models", () => HttpResponse.json(models)),
    http.get("/api/v1/rentals/assets", () => HttpResponse.json([])),
    http.get("/api/v1/rentals/categories", () => HttpResponse.json([])),
    http.get("/api/v1/rentals/blocks", () => HttpResponse.json(onePage([]))),
    http.get("/api/v1/rentals/buffer-rules", () => HttpResponse.json([])),
    http.get("/api/v1/rentals/price-rules", () =>
      HttpResponse.json({ currency: "PLN", rules: [] }),
    ),
    http.get("/api/v1/rentals/terms", () =>
      HttpResponse.json({ body: "<p>Sample</p>", is_sample: true }),
    ),
  );
});

afterEach(() => {
  signOut();
});

describe("the buffer settings when a read failed", () => {
  it("does not call unread buffer rules none, and saves over none unseen", async () => {
    let failing = true;
    server.use(
      http.get("/api/v1/rentals/buffer-rules", () =>
        failing ? down() : HttpResponse.json([]),
      ),
    );
    renderWithProviders(<RentalsSettingsPage />);
    const user = userEvent.setup();

    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText(t("buffers.empty"))).toBeNull();
    await screen.findByRole("option", { name: "Projektor 4K" });
    await user.selectOptions(
      screen.getByLabelText(t("buffers.which")),
      "Projektor 4K",
    );
    const save = screen.getByRole("button", { name: t("buffers.save") });
    expect(save).toBeDisabled();

    failing = false;
    await user.click(retry);

    expect(await screen.findByText(t("buffers.empty"))).toBeVisible();
    expect(save).toBeEnabled();
  });

  it("offers to read the failed choice lists again", async () => {
    let failing = true;
    server.use(
      http.get("/api/v1/rentals/models", () =>
        failing ? down() : HttpResponse.json(models),
      ),
    );
    renderWithProviders(<RentalsSettingsPage />);
    const user = userEvent.setup();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      t("errors.loadChoices"),
    );
    failing = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("the blocks page when a read failed", () => {
  it("offers to read the failed list of units again", async () => {
    let failing = true;
    server.use(
      http.get("/api/v1/rentals/assets", () =>
        failing ? down() : HttpResponse.json([]),
      ),
    );
    renderWithProviders(<BlocksPage />);
    const user = userEvent.setup();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      t("errors.loadChoices"),
    );
    failing = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
