import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import i18next from "i18next";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, type ComponentType } from "react";
import { http, HttpResponse } from "msw";
import { server } from "./mocks/server";
import type { MakerRecipe, ProductionOrder } from "@/modules/maker/types/maker";
import { bomLine, makerRecipe, productionOrder } from "./factories/maker";

/**
 * The cured-meats example's two slots, rendered from the files the module
 * ships.
 *
 * They live outside `frontend/`, so a bare `react` import there cannot resolve;
 * the sources are copied into a scratch directory inside the frontend first,
 * as the quickstart test does with its documented files. That also means these
 * tests exercise the example as an author would install it, not a copy kept in
 * the core tree.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND = path.resolve(HERE, "../..");
const REPO_ROOT =
  process.env.INVENTARI_REPO_ROOT ?? path.resolve(FRONTEND, "..");
const EXAMPLE = path.join(REPO_ROOT, "examples/cured_meats/frontend");
const SCRATCH = path.join(FRONTEND, ".cured-meats-example");

let CuringLog: ComponentType<{ data: { order: ProductionOrder } }>;
let CuringCalculator: ComponentType<{ data: { recipe: MakerRecipe } }>;

beforeAll(async () => {
  fs.rmSync(SCRATCH, { recursive: true, force: true });
  fs.mkdirSync(path.join(SCRATCH, "components"), { recursive: true });
  fs.copyFileSync(
    path.join(EXAMPLE, "curing.ts"),
    path.join(SCRATCH, "curing.ts"),
  );
  for (const component of ["CuringLog.tsx", "CuringCalculator.tsx"]) {
    fs.copyFileSync(
      path.join(EXAMPLE, "components", component),
      path.join(SCRATCH, "components", component),
    );
  }
  const catalog = JSON.parse(
    fs.readFileSync(path.join(EXAMPLE, "i18n/en.json"), "utf8"),
  ) as Record<string, unknown>;
  i18next.addResourceBundle("en", "cured_meats", catalog, true, true);

  CuringLog = (
    await import(
      /* @vite-ignore */ path.join(SCRATCH, "components/CuringLog.tsx")
    )
  ).default as typeof CuringLog;
  CuringCalculator = (
    await import(
      /* @vite-ignore */ path.join(SCRATCH, "components/CuringCalculator.tsx")
    )
  ).default as typeof CuringCalculator;
});

afterAll(() => {
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

function orderWith(status: string, log: unknown): ProductionOrder {
  return productionOrder({ status, meta_data: { cured_meats: { log } } });
}

function curedRecipe(): MakerRecipe {
  return makerRecipe({
    name: "Cured pork shoulder",
    lines: [
      bomLine({
        id: "line-1",
        child_template_id: "tpl-meat",
        child_template_name: "Pork shoulder",
      }),
    ],
    meta_data: {
      cured_meats: {
        base_template_id: "tpl-meat",
        salt_g_per_kg: "25",
      },
    },
  });
}

describe("cured meats example — the batch log", () => {
  it("reads the log the module stored once the batch starts", async () => {
    let storedLog: unknown[] = [];
    server.use(
      http.get("*/api/v1/cured-meats/batches/:batchId", () =>
        HttpResponse.json({ log: storedLog }),
      ),
    );

    const { rerender } = render(
      createElement(CuringLog, { data: { order: orderWith("DRAFT", []) } }),
    );
    expect(screen.getByText("Nothing logged yet.")).toBeInTheDocument();

    // The order refreshed with the start, before the outbox delivered the
    // event: its own fields still carry an empty log, but the module's has it.
    storedLog = [{ event: "batch_started", at: new Date().toISOString() }];
    rerender(
      createElement(CuringLog, {
        data: { order: orderWith("IN_PROGRESS", []) },
      }),
    );

    expect(await screen.findByText("Started")).toBeInTheDocument();
    expect(screen.queryByText("Nothing logged yet.")).not.toBeInTheDocument();
  });
});

describe("cured meats example — the recipe calculator", () => {
  it("keeps the server's reason when it refuses the salt amount", async () => {
    const refusal =
      "A recipe may use at most 30 g of curing salt per kg of meat: that keeps the added nitrite within the EU limit of 150 mg/kg.";
    server.use(
      http.put("*/api/v1/cured-meats/recipes/:recipeId", () =>
        HttpResponse.json({ detail: refusal }, { status: 422 }),
      ),
    );

    render(
      createElement(CuringCalculator, { data: { recipe: curedRecipe() } }),
    );
    fireEvent.change(screen.getByLabelText("Curing salt per kg of meat (g)"), {
      target: { value: "40" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(refusal);
    expect(alert).not.toHaveTextContent("The settings were not saved");
  });
});
