/**
 * Recording a run already made and putting a portion on the shelf both create
 * stock, so each goes under a key: a press repeated after a lost answer is
 * answered with the first run instead of making a second one.
 */
import { afterEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { forgetLostAnswers } from "@/lib/api/idempotency";
import { productionApi } from "./production";

afterEach(() => forgetLostAnswers());

describe.each([
  [
    "recording a run already made",
    "*/api/v1/maker/production/orders/made",
    () =>
      productionApi.recordMade({
        output_template_id: "t1",
        output_location_id: "s1",
        planned_qty: "2",
      }),
  ],
  [
    "putting a portion on the shelf",
    "*/api/v1/maker/production/orders/o1/portions",
    () => productionApi.addPortion("o1", { qty: "2" }),
  ],
])("%s", (_name, path, send) => {
  it("sends the press repeated after a lost answer under the same key", async () => {
    const keys: (string | null)[] = [];
    let lost = true;
    server.use(
      http.post(path, ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        return lost ? HttpResponse.error() : HttpResponse.json({ id: "o1" });
      }),
    );

    await expect(send()).rejects.toThrow();
    lost = false;
    await send();
    await send();

    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });
});
