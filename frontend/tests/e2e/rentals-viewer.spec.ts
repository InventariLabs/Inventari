import { randomUUID } from "node:crypto";
import { type APIRequestContext, type Page } from "@playwright/test";

import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * A viewer holds rentals:read and not rentals:write. The module's screens may
 * show the records, and every write action is hidden or disabled under the
 * same read-only notice: Today, the bookings list, the kits page and the
 * new-booking sheet. The sheet names the missing permission rather than
 * reporting a refused check.
 */

const UID = randomUUID().slice(0, 8);
const VIEWER_PASSWORD = "Viewer-Only-9x!";

test.describe("Rentals — a viewer is offered no write", () => {
  test.describe.configure({ mode: "serial" });

  let ctx: APIRequestContext;
  let api: ApiHelper;
  let token: string;
  let viewerRefresh = "";
  let viewerId = "";

  test.beforeAll(async ({ playwright, baseURL }) => {
    ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;

    const email = `rentals-viewer-${UID}@example.com`;
    const invited = await ctx.post(
      "/api/v1/organizations/my/invitation-code",
      {
        headers: { Authorization: `Bearer ${token}` },
        data: { email, role: "viewer" },
      },
    );
    expect(invited.ok(), await invited.text()).toBe(true);
    const { code } = (await invited.json()) as { code: string };

    const registered = await ctx.post("/api/v1/auth/register", {
      data: { email, password: VIEWER_PASSWORD, invite_code: code },
    });
    expect(registered.ok(), await registered.text()).toBe(true);

    const viewer = await api.login(email, VIEWER_PASSWORD);
    viewerRefresh = viewer.refresh_token;
    const me = await ctx.get("/api/v1/auth/me", {
      headers: { Authorization: `Bearer ${viewer.access_token}` },
    });
    expect(me.ok(), await me.text()).toBe(true);
    viewerId = ((await me.json()) as { id: string }).id;
  });

  test.afterAll(async () => {
    if (viewerId) {
      await ctx
        .post(`/api/v1/organizations/my/remove-member/${viewerId}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        .catch(() => {});
    }
    await ctx.dispose();
  });

  async function signInViewer(page: Page, baseURL?: string) {
    const origin = new URL(baseURL ?? "http://127.0.0.1:5173").origin;
    await page.context().clearCookies();
    await page.context().addCookies([
      {
        name: "refresh_token",
        value: viewerRefresh,
        url: origin,
        httpOnly: true,
        secure: origin.startsWith("https:"),
        sameSite: "Lax" as const,
      },
    ]);
  }

  test("Today, Bookings, Kits and the new-booking sheet hold no write", async ({
    page,
    baseURL,
  }) => {
    await signInViewer(page, baseURL);
    const notice = "You can view this, not change it";

    await page.goto("/rentals");
    await expect(page.getByText(notice).first()).toBeVisible();
    await expect(
      page.getByRole("link", { name: "How it works" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "New booking" }),
    ).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Take back/ })).toHaveCount(0);

    await page.goto("/rentals/bookings");
    await expect(page.getByText(notice).first()).toBeVisible();
    await expect(
      page.getByRole("link", { name: "New booking" }),
    ).toHaveCount(0);

    await page.goto("/rentals/kits");
    await expect(page.getByText(notice).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "New kit" })).toHaveCount(0);

    await page.goto("/rentals/bookings/new");
    await expect(page.getByText(notice).first()).toBeVisible();
    await expect(
      page.getByText("Your account can view rentals but cannot change them."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Book" })).toBeDisabled();
    await expect(
      page.getByText("The availability check failed. Try again."),
    ).toHaveCount(0);
  });
});
