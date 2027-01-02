import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { recordRequests } from "@/test/requestLog";
import { server } from "@/test/mocks/server";
import { planBatchFromCulinary } from "./recipeBridge";

/**
 * "Cook a batch for stock" is one request: it plans the run, or it is refused
 * and nothing is saved.
 */
describe("recipe → maker bridge", () => {
  const body = {
    source_recipe_id: "r1",
    output_template_id: "t1",
    run: { planned_qty: "6", output_location_id: "l1" },
  };

  it("plans the run with everything it needs in one request", async () => {
    const log = recordRequests(() => ({ id: "m1", order_id: "o1" }));
    await expect(planBatchFromCulinary(body as never)).resolves.toEqual({
      orderId: "o1",
    });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      method: "POST",
      path: "/maker/recipes/from-recipe",
      body,
    });
  });

  const refuse = (detail: object) =>
    server.use(
      http.post("/api/v1/maker/recipes/from-recipe", () =>
        HttpResponse.json({ detail }, { status: 422 }),
      ),
    );

  it.each([[[]], [[{ id: "i1", name: "walnuts", quantity: "1" }]]])(
    "answers the ingredients to read first, also when none is left: %j",
    async (missing) => {
      refuse({ error: "missing_ingredients", missing_ingredients: missing });
      await expect(planBatchFromCulinary(body as never)).resolves.toEqual({
        orderId: null,
        missing,
      });
    },
  );

  it("passes any other refusal on", async () => {
    refuse({ error: "shortage_warning", shortages: [] });
    await expect(planBatchFromCulinary(body as never)).rejects.toMatchObject({
      response: { status: 422 },
    });
  });
});
