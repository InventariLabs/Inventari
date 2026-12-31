import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { measureScreen } from "./helpers/form-rows";
import { startSeed } from "./helpers/receive-seed";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * Automated accessibility scan of the screens a user meets first.
 *
 * Runs axe-core (WCAG 2.0/2.1 A and AA rules) on each screen, and WCAG 2.2's
 * target size rule in the phone pass at 390 px, and fails on any serious or
 * critical violation the baseline does not already cover for that screen.
 * The heading rules (one `h1`, no skipped level) fail it too, although axe
 * calls them moderate: a screen reader user moves through a page by them.
 * The baseline (`a11y-baseline.json`, next to this spec) freezes, per rule,
 * the kinds of element that were flagged when the scan was switched on,
 * so the suite is green on the code that exists and red on a screen that gets
 * worse: a new rule fails, and so does a new kind of element under a rule the
 * screen already breaks. It is written by the suite, never by hand:
 *
 *   A11Y_WRITE_BASELINE=1 npx playwright test a11y-axe --project=chromium --workers=1
 *
 * A kind of element is `signature()`: the tag with the attributes the markup
 * decides (class, role, type, data-testid). Neither axe's selector nor a node
 * count would do: the selector carries `:nth-child` positions, generated ids
 * and CSS classes picked by what else is on the page, and a count grows with
 * the data of the stack (one flagged button per item row, one tile per
 * enabled module), so the gate would flap on whatever the other specs created.
 * The price: a new element that is the very same kind as a frozen one (the
 * same component, copied) is not told apart from it.
 *
 * A signature in the baseline that no longer fires is reported in the run's
 * annotations ("paid") but does not fail it. Lower the paid entries with the
 * flag above.
 *
 * Every scan attaches its full report (all impacts, with the offending nodes)
 * to the test, so the HTML report is the list of what to fix.
 */

const BASELINE_PATH = new URL("./a11y-baseline.json", import.meta.url);
const WRITE_BASELINE = process.env.A11Y_WRITE_BASELINE === "1";
const BLOCKING = new Set(["serious", "critical"]);
// Best-practice rules to axe: no WCAG tag selects them, and they are moderate.
const HEADING_RULES = ["heading-order", "page-has-heading-one"];

type Baseline = { screens: Record<string, Record<string, string[]>> };

const readBaseline = (): Baseline =>
  JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
const baseline = readBaseline();

/** Record what a screen shows now. One worker at a time: see the header. */
function writeScreen(screen: string, found: Record<string, string[]>) {
  const { screens } = readBaseline();
  if (Object.keys(found).length > 0) screens[screen] = found;
  else delete screens[screen];
  const sorted = Object.fromEntries(
    Object.entries(screens).sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(
    BASELINE_PATH,
    `${JSON.stringify({ screens: sorted }, null, 2)}\n`,
  );
}

/** The kind of element a node is; see the header for why not its selector. */
function signature(html: string): string {
  const [, tag = "", attrs = ""] = html.match(/^<([\w-]+)([^>]*)>/) ?? [];
  const kept = ["class", "role", "type", "data-testid"].flatMap((name) => {
    const value = new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1];
    return value === undefined ? [] : [`${name}=${value}`];
  });
  return [tag, ...kept].join(" ");
}

async function scan(
  page: Page,
  screen: string,
  { wcag22 = false }: { wcag22?: boolean } = {},
) {
  // A screen that fades in (the sign-in form takes 700 ms) is measured with
  // its text still half transparent when the machine is slow, and axe then
  // reports the contrast of a frame nobody reads. Wait for the animations
  // that end; a spinner's never does.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  // axe ships `target-size` disabled by default; a tag alone does not turn
  // it on. Asking for it explicitly is the whole point of the phone pass:
  // a 16 px checkbox beside a 10 px dead zone is not a 24 px target, and
  // WCAG 2.2 AA asks for one.
  const asked = [...HEADING_RULES, ...(wcag22 ? ["target-size"] : [])];
  // `options` replaces what `withTags` sets, so both go in one call. The
  // phone pass names no tags: it runs every rule axe turns on by default.
  const results = await new AxeBuilder({ page })
    .options({
      ...(wcag22
        ? {}
        : {
            runOnly: {
              type: "tag",
              values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
            },
          }),
      rules: Object.fromEntries(asked.map((id) => [id, { enabled: true }])),
    })
    .analyze();

  const blocking = results.violations.filter(
    (v) => BLOCKING.has(v.impact ?? "") || HEADING_RULES.includes(v.id),
  );
  const found = Object.fromEntries(
    blocking
      .map(
        (v) =>
          [
            v.id,
            [...new Set(v.nodes.map((n) => signature(n.html)))].sort(),
          ] as const,
      )
      .sort(([a], [b]) => a.localeCompare(b)),
  );

  await test.info().attach(`axe-${screen}.json`, {
    contentType: "application/json",
    body: JSON.stringify(
      results.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        helpUrl: v.helpUrl,
        nodes: v.nodes.map((n) => ({
          target: n.target,
          html: n.html,
          summary: n.failureSummary,
        })),
      })),
      null,
      2,
    ),
  });

  test.info().annotations.push({ type: "url", description: page.url() });

  const frozen = baseline.screens[screen] ?? {};
  for (const [id, signatures] of Object.entries(frozen)) {
    const gone = signatures.filter((sig) => !found[id]?.includes(sig));
    if (gone.length > 0) {
      test.info().annotations.push({
        type: "paid",
        description: `${screen}: ${id} no longer flags ${gone.join(" | ")}`,
      });
    }
  }
  // The same screens are where the form rows are measured; the dark theme
  // moves nothing.
  if (!screen.endsWith("-dark")) await measureScreen(page, screen);
  if (WRITE_BASELINE) {
    writeScreen(screen, found);
    return;
  }

  const fresh = Object.entries(found).flatMap(([id, signatures]) =>
    signatures
      .filter((sig) => !frozen[id]?.includes(sig))
      .map((sig) => `${id}: ${sig}`),
  );
  expect(
    fresh,
    `${screen}: accessibility violations beyond the baseline`,
  ).toEqual([]);
}

async function settle(page: Page) {
  await page
    .waitForLoadState("networkidle", { timeout: 15000 })
    .catch(() => {});
  await expect(page.getByRole("heading").first()).toBeVisible({
    timeout: 15000,
  });
}

test.describe("Accessibility — axe scan of the first screens", () => {
  test("login", async ({ page }) => {
    await page.goto("/login");
    await settle(page);
    await scan(page, "login");
  });

  test.describe("phone at 390 px", () => {
    // WCAG 2.2's target size (24 × 24 CSS px, outside running text) is the
    // class the 2026-11 QA round met again and again at 390: document
    // register checkboxes, label-pool select-all, audit-log copy buttons,
    // recipe collections' Rename/Delete, asset-card checkboxes. The desktop
    // pass below never measured it — axe's WCAG 2.0/2.1 tag set does not
    // include the rule — so a screen could lose a target and stay green.
    const PHONE = { width: 390, height: 844 };

    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(PHONE);
    });

    test("item list at 390", async ({ page, authenticatedPage }) => {
      await page.goto("/inventory/items");
      await settle(page);
      await scan(page, "phone-item-list", { wcag22: true });
    });

    // The answer is stubbed: every worker shares the one organization, and a
    // real switch would take the other modules away from their specs.
    for (const { who, path, shown, marker } of [
      {
        who: "the organization",
        path: "focus",
        shown: { applied: true, focus_module: "equipment" },
        marker: "Equipment Tracking. Only this module",
      },
      {
        who: "the reader",
        path: "focus/mine",
        shown: { focus_module: "equipment" },
        marker: "Equipment Tracking. Show all",
      },
    ]) {
      test(`one module shown by ${who} at 390`, async ({
        page,
        authenticatedPage,
      }) => {
        await page.route(`**/api/v1/modules/${path}`, async (route) => {
          const response = await route.fetch();
          await route.fulfill({
            response,
            json: { ...(await response.json()), ...shown },
          });
        });
        await page.goto("/equipment");
        await settle(page);
        await expect(page.getByLabel(marker)).toBeVisible();
        await scan(page, "phone-one-module", { wcag22: true });
      });
    }

    test("storages at 390", async ({ page, authenticatedPage }) => {
      await page.goto("/inventory/locations");
      await settle(page);
      await scan(page, "phone-storages", { wcag22: true });
    });

    test("dashboard at 390", async ({ page, authenticatedPage }) => {
      await page.goto("/launcher");
      await settle(page);
      await scan(page, "phone-dashboard", { wcag22: true });
    });

    test("item form at 390", async ({ page, authenticatedPage }) => {
      await page.goto("/inventory/items/add");
      await settle(page);
      await scan(page, "phone-item-form", { wcag22: true });
    });

    test("label pool at 390", async ({ page, authenticatedPage, request }) => {
      // A phone draws the ticks only while selecting, and only over labels,
      // and the E2E seed creates none: seed a few so the scan reads them.
      const api = new ApiHelper(request);
      const { access_token: token } = await api.login(
        ADMIN_EMAIL,
        ADMIN_PASSWORD,
      );
      const labels = await api.generateLabels(token, 3, "AXE");
      try {
        await page.goto("/inventory/labels");
        await settle(page);
        await page.getByRole("button", { name: "More actions" }).click();
        await page.getByRole("button", { name: "Select labels" }).click();
        await expect(
          page.getByRole("checkbox", { name: "Select all" }),
        ).toBeVisible({ timeout: 15000 });
        await scan(page, "phone-label-pool", { wcag22: true });
      } finally {
        await Promise.all(
          labels.map((l) => api.deleteLabel(token, l.id).catch(() => {})),
        );
      }
    });

    test("audit log at 390", async ({ page, authenticatedPage }) => {
      await page.goto("/settings/audit-log");
      await settle(page);
      await scan(page, "phone-audit-log", { wcag22: true });
    });

    // The screens the round met the class on: the register's checkboxes, the
    // recipe collections' Rename/Delete, and the asset cards' checkboxes. A
    // fresh stack holds none of those rows, so each test seeds what it scans
    // and waits for the control the target-size rule measures.
    test("document register at 390", async ({
      page,
      authenticatedPage,
      playwright,
      baseURL,
    }, testInfo) => {
      const seed = await startSeed({ playwright }, baseURL, testInfo);
      const shelf = await seed.shelf("Shelf");
      const supplier = await seed.partner("Supplier", "SUPPLIER");
      const product = await seed.product("Milk");
      const receipt = await seed.api.createDocument(seed.token, {
        type: "IN",
        partner_id: supplier.id,
        target_location_id: shelf.id,
        lines: [{ product_template_id: product.id, expected_quantity: 4 }],
      });
      await seed.api.confirmDocument(seed.token, receipt.id);
      await seed.api.completeDocument(seed.token, receipt.id);
      const number = (await seed.api.getDocument(seed.token, receipt.id))
        .number as string;

      await page.goto("/warehouse/register");
      await settle(page);
      // The register opens as groups; the rows the scan measures are inside
      // the one holding the receipt. Grouped by partner, that group is the
      // supplier made here, so the receipt is on its first page however many
      // receipts the stack already holds (a group shows 50 rows, oldest first).
      await page.getByRole("button", { name: "Partner", exact: true }).click();
      await page.getByTestId(`register-group-${supplier.name}`).click();
      await expect(
        page.getByRole("link", { name: new RegExp(number) }),
      ).toBeVisible({ timeout: 15000 });
      await scan(page, "phone-document-register", { wcag22: true });
    });

    test("recipes at 390", async ({ page, authenticatedPage, request }) => {
      const api = new ApiHelper(request);
      const { access_token: token } = await api.login(
        ADMIN_EMAIL,
        ADMIN_PASSWORD,
      );
      const stamp = Date.now().toString(36);
      const name = `E2E-Axe-Collection-${stamp}`;
      const made = await request.post("/api/v1/recipes/collections", {
        headers: { Authorization: `Bearer ${token}` },
        data: { name },
      });
      expect(made.ok(), await made.text()).toBe(true);
      const collection = (await made.json()) as { id: string };
      const recipe = await api.createRecipe(token, {
        name: `E2E-Axe-Recipe-${stamp}`,
        servings: 2,
        ingredients: [],
      });
      try {
        await page.goto("/recipes");
        await settle(page);
        await expect(page.getByTestId("recipe-card").first()).toBeVisible({
          timeout: 15000,
        });
        await scan(page, "phone-recipes", { wcag22: true });
        // The filter sheet offers what can be done with the collection chosen in it.
        await page.getByTestId("list-filters").click();
        const sheet = page.getByRole("dialog");
        await sheet.getByLabel("Collection").selectOption({ label: name });
        await expect(
          sheet.getByRole("button", { name: "Rename", exact: true }),
        ).toBeVisible();
        await settle(page);
        await scan(page, "phone-recipes-filters", { wcag22: true });
      } finally {
        await api.deleteRecipe(token, recipe.id).catch(() => {});
        await request.delete(`/api/v1/recipes/collections/${collection.id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    });

    test("asset list at 390", async ({ page, authenticatedPage, request }) => {
      const api = new ApiHelper(request);
      const { access_token: token } = await api.login(
        ADMIN_EMAIL,
        ADMIN_PASSWORD,
      );
      const stamp = Date.now().toString(36);
      const storage = await api.createStorage(token, {
        name: `E2E-Axe-Assets-${stamp}`,
      });
      const asset = await api.createEquipmentItem(token, {
        name: `E2E-Axe-Asset-${stamp}`,
        quantity: 1,
        location_id: storage.id,
        metadata: { equipment: { equipment_status: "AVAILABLE" } },
      });
      try {
        await page.goto("/equipment/assets");
        await settle(page);
        await expect(
          page
            .getByText(`E2E-Axe-Asset-${stamp}`)
            .locator("visible=true")
            .first(),
        ).toBeVisible({ timeout: 15000 });
        // The checkbox is the target to measure. Rows that carry one only
        // while selecting need "Select" pressed; cards that always carry one
        // do not. Without such cards the two clicks need no condition.
        const checkbox = page.getByRole("checkbox", {
          name: `Select asset E2E-Axe-Asset-${stamp}`,
        });
        if (!(await checkbox.isVisible())) {
          await page
            .getByRole("button", { name: "More actions", exact: true })
            .click();
          await page
            .getByRole("dialog")
            .getByRole("button", { name: "Select", exact: true })
            .click();
        }
        await expect(checkbox).toBeVisible();
        await scan(page, "phone-asset-list", { wcag22: true });
      } finally {
        await api.deleteItem(token, asset.id).catch(() => {});
        await api.deleteStorage(token, storage.id).catch(() => {});
      }
    });
  });

  test.describe("signed in", () => {
    // The `authenticatedPage` fixture signs the page in; every test asks for it.

    // The tray draws an unread badge only while something is unread, so a
    // scan of a header without one is green and the same scan after other
    // specs have filled the inbox is not. Serve a fixed inbox of unread
    // notifications to every signed-in screen: the badge is scanned on
    // purpose, in the same state whatever ran before. Two digits, because
    // axe sets a one-character badge aside as "too short to be text" and
    // never measures it.
    const UNREAD = 12;
    test.beforeEach(async ({ page }) => {
      await page.route(/\/api\/v1\/notifications(\?.*)?$/, async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const items = Array.from({ length: UNREAD }, (_, i) => ({
          id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
          title: "Low stock alert",
          message: "An item is running low",
          is_read: false,
          created_at: new Date().toISOString(),
        }));
        await route.fulfill({
          json: {
            items,
            total: items.length,
            limit: 200,
            offset: 0,
            has_more: false,
          },
        });
      });
    });

    test("onboarding", async ({ page, authenticatedPage }) => {
      // The seeded organization finished onboarding, so the route would send
      // the page away. Tell the app it has not, and leave the rest of the
      // organization (and the profile list the wizard shows) real.
      await page.route("**/api/v1/organizations/my", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), onboarding_completed: false },
        });
      });
      await page.goto("/onboarding");
      await settle(page);
      expect(new URL(page.url()).pathname).toBe("/onboarding");
      await scan(page, "onboarding");
    });

    test("dashboard", async ({ page, authenticatedPage }) => {
      await page.goto("/launcher");
      await settle(page);
      // The badge is what the scan is here to measure.
      await expect(
        page.getByRole("button", { name: new RegExp(`${UNREAD} unread`, "i") }),
      ).toBeVisible();
      await scan(page, "dashboard");
    });

    test("item list", async ({ page, authenticatedPage, request }) => {
      // A row draws its label code chip only once a label is on the record,
      // and the E2E seed labels none: without one the scan never measured
      // the chip, and its text failed contrast unseen. The list opens newest
      // first, so the record made here is on its first page.
      const api = new ApiHelper(request);
      const { access_token: token } = await api.login(
        ADMIN_EMAIL,
        ADMIN_PASSWORD,
      );
      const stamp = Date.now().toString(36);
      const storage = await api.createStorage(token, {
        name: `E2E-Axe-Labelled-${stamp}`,
      });
      const item = await api.createItem(token, {
        name: `E2E-Axe-Labelled-${stamp}`,
        quantity: 1,
        unit: "pcs",
        location_id: storage.id,
      });
      const [label] = await api.generateLabels(token, 1, "STM");
      try {
        const assigned = await request.post(
          `/api/v1/labels/pool/${label.short_code}/assign-item`,
          {
            headers: { Authorization: `Bearer ${token}` },
            params: { item_id: item.id },
          },
        );
        expect(assigned.ok(), await assigned.text()).toBe(true);

        await page.goto("/inventory/items");
        await settle(page);
        await expect(
          page.getByText(label.short_code).locator("visible=true").first(),
        ).toBeVisible({ timeout: 15000 });
        await scan(page, "item-list");

        // The chip's colour steps resolve differently in the dark theme, and
        // a `dark:` class paints only there, so the light scan says nothing
        // about it. The app follows the system until a person picks a theme.
        await page.emulateMedia({ colorScheme: "dark" });
        await expect(page.locator("html")).toHaveClass(/\bdark\b/);
        await scan(page, "item-list-dark");
      } finally {
        await api.deleteItem(token, item.id).catch(() => {});
        await api.deleteLabel(token, label.id).catch(() => {});
        await api.deleteStorage(token, storage.id).catch(() => {});
      }
    });

    test("item form", async ({ page, authenticatedPage }) => {
      await page.goto("/inventory/items/add");
      await settle(page);
      await scan(page, "item-form");
    });

    test("storages", async ({ page, authenticatedPage }) => {
      await page.goto("/inventory/locations");
      await settle(page);
      await scan(page, "storages");
    });

    test("document form", async ({ page, authenticatedPage }) => {
      await page.goto("/warehouse");
      await settle(page);
      await page.getByRole("button", { name: /new document/i }).click();
      await page
        .getByRole("menuitem", { name: /receipt/i })
        .first()
        .click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible({ timeout: 15000 });
      // Scanning mid-animation reads colours half way between two states.
      await dialog.evaluate((el) =>
        Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
      await scan(page, "document-form");
    });

    test("settings", async ({ page, authenticatedPage, request }) => {
      // The screen draws one more row, on a raised surface, once a person
      // has asked for access: seed one so the scan reads that row too.
      const api = new ApiHelper(request);
      const { access_token: token } = await api.login(
        ADMIN_EMAIL,
        ADMIN_PASSWORD,
      );
      const headers = { Authorization: `Bearer ${token}` };
      const email = `axe-request-${randomUUID()}@example.com`;
      const created = await request.post("/api/v1/auth/registration-request", {
        data: { email, full_name: "Axe Requester" },
      });
      expect(created.ok()).toBe(true);
      const listed = await request.get("/api/v1/auth/registration-requests", {
        headers,
      });
      const { items } = await listed.json();
      const seeded = items.find((r: { email: string }) => r.email === email);
      expect(seeded, "the seeded access request is listed").toBeTruthy();

      try {
        await page.goto("/settings");
        await settle(page);
        await expect(page.getByText(email)).toBeVisible({ timeout: 15000 });
        await scan(page, "settings");
      } finally {
        await request.post(
          `/api/v1/auth/registration-requests/${seeded.id}/reject`,
          { headers },
        );
      }
    });
  });
});
