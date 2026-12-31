import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { pickDay } from "./helpers/date-picker";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * The rentals flows in a browser: a booking with an "any unit" line made on
 * the booking page (a line that does not fit and both ways out), its hand-out by scan at phone width, and its return with "needs
 * service" that moves a later booking.
 */

const RENTALS = "/api/v1/rentals";

function daysFromNow(days: number, hour = 9): Date {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() + days);
  value.setUTCHours(hour, 0, 0, 0);
  return value;
}

function dateInput(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function at(value: Date): string {
  return value.toISOString();
}

test.describe("Rentals — booking page, phone hand-out and a service return", () => {
  test.describe.configure({ mode: "serial" });

  let api: ApiHelper;
  let token: string;
  let categoryId = "";
  let storageId = "";
  let model = "";
  let kitId = "";
  // Longer than a tile's one line at a phone width: it has to wrap whole.
  let kitName = "";
  const items: string[] = [];
  const serials: string[] = [];

  test.beforeAll(async ({ playwright, baseURL }, workerInfo) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
    const unique = `${workerInfo.project.name}-${Date.now().toString(36)}${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    model = `Projector ${unique.slice(-8)}`;

    const storages = await api.listStorages(token);
    storageId = process.env.E2E_STORAGE_ID || storages[0]?.id || "";
    const category = await api.createCategoryIdempotent(token, {
      name: `E2E-Rentals-${unique}`,
      context_tag: "equipment",
    });
    categoryId = category.id;
    // The model of an asset is its product template, not a free-text field;
    // one template and three records of it is one fleet of three units.
    const template = await api.createProductTemplate(token, { name: model });

    for (let index = 1; index <= 3; index += 1) {
      const item = await api.createEquipmentItem(token, {
        name: `${model} #${index}`,
        template_id: template.id,
        quantity: 1,
        location_id: storageId,
        category_id: categoryId,
        metadata: {
          equipment: {
            serial_number: `RENT-${unique}-${index}`,
            equipment_status: "AVAILABLE",
          },
        },
      });
      items.push(item.id);
      serials.push(`RENT-${unique}-${index}`);
    }

    kitName = `Stage kit with projector and microphone ${unique}`;
    expect(kitName.length).toBeGreaterThan(36);
    const kit = await api.createRentalKit(token, {
      name: kitName,
      members: [{ model, quantity: 1 }],
    });
    kitId = String(kit.id);
  });

  test.afterAll(async () => {
    if (kitId) await api.deleteRentalKit(token, kitId).catch(() => {});
    for (const id of items) {
      await api.deleteItem(token, id).catch(() => {});
    }
  });

  test("the booking page holds long names and both halves at both widths", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/rentals/bookings/new");
      await expect(
        page.getByRole("heading", { name: "New booking" }).first(),
      ).toBeVisible();

      // The name is the only place the page says which set is taken.
      await page
        .getByRole("textbox", { name: "Search equipment or scan a label" })
        .fill(kitName);
      const tile = page.getByRole("listitem", { name: kitName });
      await expect(tile).toBeVisible({ timeout: 15000 });
      const whole = await tile
        .getByText(kitName, { exact: true })
        .evaluate(
          (element) =>
            element.scrollWidth <= element.clientWidth + 1 &&
            element.scrollHeight <= element.clientHeight + 1,
        );
      expect(whole).toBe(true);
      await tile.getByRole("button", { name: `Add ${kitName}` }).click();

      await page.getByRole("button", { name: "Other dates" }).click();
      for (const label of ["Pickup: date", "Return: date"]) {
        const field = page.getByLabel(label);
        const day = /\d{2}[./]\d{2}[./]\d{4}/;
        // A box to type in beside a keyboard, a button on a phone.
        if (width === 1440) await expect(field).toHaveValue(day);
        else await expect(field).toHaveText(day);
        const dateBox = await field.boundingBox();
        const timeBox = await page
          .getByLabel(label.replace("date", "time"))
          .boundingBox();
        expect(dateBox!.height).toBeCloseTo(timeBox!.height, 0);
        expect(dateBox!.width).toBeGreaterThan(timeBox!.width);
      }

      const bill = page.getByRole("region", { name: "Bill" });
      const overflows = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflows).toBe(false);
      if (width === 1440) {
        // The bill stands beside the things.
        const billBox = await bill.boundingBox();
        const tileBox = await tile.boundingBox();
        expect(billBox!.x).toBeGreaterThan(tileBox!.x + tileBox!.width);
      } else {
        // A phone takes the two halves one after the other.
        await expect(bill).toBeHidden();
        await page.getByRole("button", { name: "Next: who takes it" }).click();
        await expect(bill).toContainText(kitName);
        await expect(
          page.getByRole("combobox", { name: "Client" }),
        ).toBeVisible();
        await page.getByRole("button", { name: "Back to the things" }).click();
        await expect(tile).toBeVisible();
      }
    }
  });

  test("an any-unit line that does not fit offers fewer units and the nearest window", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    const borrower = `E2E Sheet Borrower ${Date.now().toString(36)}`;
    await page.goto("/rentals/bookings/new");
    await expect(
      page.getByRole("heading", { name: "New booking" }).first(),
    ).toBeVisible();

    // A client the list lacks is added inside the form; the name is enough.
    await page.getByRole("combobox", { name: "Client" }).click();
    // A row under the clients there are, a lone button where there are none.
    await page
      .getByRole("dialog", { name: "Client" })
      .getByText("New client", { exact: true })
      .click();
    const newClient = page.getByRole("group", { name: "New client" });
    await newClient.getByLabel(/^Name/).fill(borrower);
    await newClient.getByRole("button", { name: "Add client" }).click();
    await expect(page.getByRole("combobox", { name: "Client" })).toContainText(
      borrower,
    );
    await page
      .getByRole("textbox", { name: "Search equipment or scan a label" })
      .fill(model);
    await page.getByRole("button", { name: `Add ${model}` }).click();
    await expect(page.getByRole("button", { name: /^Book/ })).toBeEnabled({
      timeout: 15000,
    });

    // The page opens on tomorrow 09:00 through two days later at 16:00. Two of
    // the three units are promised for that window while this form is open.
    await api.createRentalBooking(token, {
      starts_at: at(daysFromNow(1, 9)),
      ends_at: at(daysFromNow(3, 16)),
      borrower_name: "Existing booking",
      lines: [{ model, quantity: 2 }],
    });
    const increase = page
      .getByRole("group", { name: model, exact: true })
      .getByRole("button", { name: "Increase" });
    await increase.click();
    // Three units, two promised: only one is free for a two-unit line.
    await expect(page.getByText(/Only 1 of 2 are free/)).toBeVisible({
      timeout: 15000,
    });
    const reduce = page.getByRole("button", { name: /Reduce to 1 unit/ });
    const move = page.getByRole("button", {
      name: /Move to .*when enough are free/,
    });
    await expect(reduce).toBeVisible();
    await expect(move).toBeVisible();

    // The first way out: fewer units.
    await reduce.click();
    await expect(page.getByRole("button", { name: /^Book/ })).toBeEnabled({
      timeout: 15000,
    });

    // The second way out: the nearest window of the same length. Asking for
    // two again brings the conflict back, and the move keeps the count.
    await increase.click();
    await expect(move).toBeVisible({ timeout: 15000 });
    const period = page.getByRole("region", { name: "When" });
    const before = await period.textContent();
    await move.click();
    await expect(period).not.toHaveText(before ?? "");
    await expect(page.getByRole("button", { name: /^Book/ })).toBeEnabled({
      timeout: 15000,
    });
    await page.getByRole("button", { name: /^Book/ }).click();
    await expect(page).toHaveURL(/\/rentals$/);

    const listed = await api.listRentalBookings(
      token,
      `search=${encodeURIComponent(borrower)}&limit=5`,
    );
    expect(listed.total).toBe(1);
    const saved = await api.getRentalBooking(token, String(listed.items[0].id));
    const lines = saved.lines as Array<{ model: string; quantity: number }>;
    // The move was not a way out by itself: the line still asks for two.
    expect(lines[0]).toMatchObject({ model, quantity: 2 });
  });

  test("a phone scan hands the booking out", async ({
    page,
    authenticatedPage,
  }, workerInfo) => {
    void authenticatedPage;
    const starts = daysFromNow(25);
    const ends = daysFromNow(27, 16);
    const booking = await api.createRentalBooking(token, {
      starts_at: at(starts),
      ends_at: at(ends),
      borrower_name: `E2E Phone Borrower ${workerInfo.project.name}`,
      lines: [{ model, quantity: 1 }],
    });
    const bookingId = String(booking.id);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/rentals/bookings/${bookingId}/pickup`);

    // Scanning the unit's serial fills the "any unit" line.
    await page.getByRole("textbox", { name: "Scan" }).fill(serials[2]);
    await page.getByRole("button", { name: "Scan" }).click();
    await expect(page.getByText(/assigned|scanned/)).toBeVisible({
      timeout: 10000,
    });

    const confirm = page.getByRole("button", { name: "Confirm the hand-out" });
    await expect(confirm).toBeEnabled({ timeout: 10000 });
    await confirm.click();
    await expect(page).toHaveURL(new RegExp(`/rentals/bookings/${bookingId}$`));
    await expect(page.getByText("Handed out").first()).toBeVisible();

    const stored = await api.getRentalBooking(token, bookingId);
    expect(stored.status).toBe("PICKED_UP");
  });

  test("the calendar shows a long model name whole inside a phone's width", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    const spaced = `${model} short-throw laser projector with ceiling mount and spare lamp`;
    // One word: the line has nowhere to break but inside it.
    const unbroken = `${model.replace(" ", "")}ShortThrowLaserProjectorWithCeilingMountAndLamp`;
    for (const name of [spaced, unbroken]) {
      const template = await api.createProductTemplate(token, { name });
      const item = await api.createEquipmentItem(token, {
        name: "Calendar unit",
        template_id: template.id,
        quantity: 1,
        location_id: storageId,
        category_id: categoryId,
        metadata: { equipment: { equipment_status: "AVAILABLE" } },
      });
      items.push(item.id);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/rentals/calendar");
    for (const name of [spaced, unbroken]) {
      const title = page.locator("span").getByText(name, { exact: true });
      await expect(title).toBeVisible({ timeout: 15000 });
      // The two-week grid scrolls sideways under the title, so its text (the
      // name and the unit count) is measured at both ends of the scroll. The
      // track fades its last 24 px on a side that has more to show.
      const readable = await title.evaluate((element) => {
        let track = element.parentElement!;
        while (getComputedStyle(track).overflowX !== "auto")
          track = track.parentElement!;
        const edge = track.getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(element.parentElement!);
        return [0, track.scrollWidth].map((left) => {
          track.scrollLeft = left;
          const lines = Array.from(text.getClientRects());
          return {
            scrolled: track.scrollLeft > 0,
            startsInside: lines.every((line) => line.left >= edge.left + 24),
            endsInside: lines.every((line) => line.right <= edge.right - 24),
          };
        });
      });
      expect(readable, name).toEqual([
        { scrolled: false, startsInside: true, endsInside: true },
        { scrolled: true, startsInside: true, endsInside: true },
      ]);
    }
  });

  test("a return that needs service moves the later booking", async ({
    page,
    authenticatedPage,
  }, workerInfo) => {
    void authenticatedPage;
    const unique = `${workerInfo.project.name}-${Date.now().toString(36)}`;
    // A model of its own: the earlier tests hold units from now on, and a
    // specific-unit return here must not be judged against their promises.
    const returnModel = `${model}-return`;
    const template = await api.createProductTemplate(token, {
      name: returnModel,
    });
    const returnUnits: string[] = [];
    for (let index = 1; index <= 2; index += 1) {
      const item = await api.createEquipmentItem(token, {
        name: `${returnModel} #${index}`,
        template_id: template.id,
        quantity: 1,
        location_id: storageId,
        category_id: categoryId,
        metadata: { equipment: { equipment_status: "AVAILABLE" } },
      });
      returnUnits.push(item.id);
      items.push(item.id);
    }

    const returning = await api.createRentalBooking(token, {
      starts_at: at(daysFromNow(10)),
      ends_at: at(daysFromNow(12, 16)),
      borrower_name: `E2E Returning ${unique}`,
      lines: [{ item_id: returnUnits[0], quantity: 1 }],
    });
    const returningId = String(returning.id);
    await api.pickupRentalBooking(token, returningId, {
      item_ids: [returnUnits[0]],
    });

    const later = await api.createRentalBooking(token, {
      starts_at: at(daysFromNow(14)),
      ends_at: at(daysFromNow(16, 16)),
      borrower_name: `E2E Later ${unique}`,
      lines: [{ item_id: returnUnits[0], quantity: 1 }],
    });
    const laterId = String(later.id);

    await page.goto(`/rentals/bookings/${returningId}`);
    await expect(
      page.getByRole("heading", { name: "Take the return" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Needs service — until the date given" })
      .click();
    await page.getByLabel("What happened").fill("Lens cracked");
    await pickDay(
      page,
      page.getByLabel("Unavailable until: date"),
      dateInput(daysFromNow(15)),
    );
    await page.getByLabel("Unavailable until: time").fill("16:00");

    await page.getByRole("button", { name: "Confirm the return" }).click();
    // The block would take the unit from a later booking; the sheet names it
    // and offers to move it to the free unit of the same model.
    await expect(
      page.getByText(/This block takes an asset booked by/),
    ).toBeVisible({ timeout: 15000 });
    const move = page.getByRole("checkbox", {
      name: /Move E2E Later .* to another unit of the same model/,
    });
    await expect(move).toBeChecked();
    await page.getByRole("button", { name: "Confirm the return" }).click();
    await expect(
      page.getByRole("heading", { name: "Take the return" }),
    ).toBeHidden({ timeout: 15000 });

    const moved = await api.getRentalBooking(token, laterId);
    const lines = moved.lines as Array<{ item_id: string }>;
    expect(lines[0].item_id).toBe(returnUnits[1]);

    const returned = await api.getRentalBooking(token, returningId);
    expect(returned.status).toBe("RETURNED");
  });
});
