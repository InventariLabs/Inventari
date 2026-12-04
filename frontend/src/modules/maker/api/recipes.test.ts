/**
 * Adding the stock of a missing ingredient creates a record, so it goes under
 * a key like the item form's save: a press repeated after a lost answer is
 * answered with the first record instead of adding a second one.
 */
import { afterEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { forgetLostAnswers } from "@/lib/api/idempotency";
import { recipeApi } from "./recipes";

afterEach(() => forgetLostAnswers());

describe("recipeApi.addIngredientStock", () => {
  it("sends the press repeated after a lost answer under the same key", async () => {
    const keys: (string | null)[] = [];
    let lost = true;
    server.use(
      http.post("*/api/v1/items", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        return lost ? HttpResponse.error() : HttpResponse.json({ id: "i1" });
      }),
    );
    const flour = {
      name: "Flour",
      template_id: "t1",
      location_id: "s1",
      quantity: "2",
      purchase_price: "",
    };

    await expect(recipeApi.addIngredientStock(flour)).rejects.toThrow();
    lost = false;
    await recipeApi.addIngredientStock(flour);
    await recipeApi.addIngredientStock(flour);

    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });
});
