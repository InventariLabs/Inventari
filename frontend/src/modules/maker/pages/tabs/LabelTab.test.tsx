import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { render, screen } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { mockPhoneViewport } from "@/test/viewport";
import { LabelTab } from "@/modules/maker/pages/tabs/LabelTab";
import type {
  LabelUnchecked,
  MakerRecipe,
  RecipeLabel,
} from "@/modules/maker/types/maker";

const recipe = {
  id: "recipe-cake",
  output_template_id: "tpl-cake",
} as unknown as MakerRecipe;

const label: RecipeLabel = {
  recipe_id: "recipe-cake",
  output_template_id: "tpl-cake",
  text: "Ingredients: Dough (WHEAT FLOUR, BUTTER), Plums, Vanilla pod.",
  ingredients: [
    {
      template_id: "tpl-dough",
      name: "Dough",
      weight_g: "600.00",
      emphasised: false,
      children: [
        {
          template_id: "tpl-flour",
          name: "Wheat flour",
          weight_g: "200.00",
          emphasised: true,
          children: [],
        },
        {
          template_id: "tpl-butter",
          name: "Butter",
          weight_g: "100.00",
          emphasised: true,
          children: [],
        },
      ],
    },
    {
      template_id: "tpl-plums",
      name: "Plums",
      weight_g: "400.00",
      emphasised: false,
      children: [],
    },
    {
      template_id: "tpl-vanilla",
      name: "Vanilla pod",
      weight_g: null,
      emphasised: false,
      children: [],
    },
  ],
  allergens: [
    {
      allergen: "gluten",
      sources: [{ template_id: "tpl-flour", name: "Wheat flour" }],
      declared_on_product: false,
    },
    {
      allergen: "milk",
      sources: [{ template_id: "tpl-butter", name: "Butter" }],
      declared_on_product: false,
    },
  ],
  may_contain: [
    {
      allergen: "nuts",
      sources: [{ template_id: "tpl-plums", name: "Plums" }],
      declared_on_product: false,
    },
  ],
  unchecked: [
    {
      template_id: "tpl-vanilla",
      name: "Vanilla pod",
      suggested_allergens: [],
      filed_in: [{ category_id: null, location_id: null }],
      used_in: [{ category_id: null, location_id: null }],
    },
  ],
  unweighed: [{ template_id: "tpl-vanilla", name: "Vanilla pod" }],
  yield_weight_g: "900.00",
  nutrition: {
    energy_kj: "1098",
    energy_kcal: "263",
    fat: "0.9",
    saturates: null,
    carbohydrate: "54.0",
    sugars: "1.1",
    protein: "7.5",
    salt: "0.00",
    missing: [
      { template_id: "tpl-plums", name: "Plums", nutrients: ["saturates"] },
      {
        template_id: "tpl-vanilla",
        name: "Vanilla pod",
        nutrients: [
          "energy_kcal",
          "fat",
          "saturates",
          "carbohydrate",
          "sugars",
          "protein",
          "salt",
        ],
      },
    ],
  },
};

function serve(body: RecipeLabel) {
  server.use(
    http.get("*/api/v1/maker/labelling/recipes/:id", () =>
      HttpResponse.json(body),
    ),
  );
}

describe("LabelTab", () => {
  it("writes the list heaviest first, a made ingredient's own in brackets, allergens emphasised", async () => {
    serve(label);
    render(<LabelTab recipe={recipe} />);

    const list = await screen.findByTestId("maker-label-list");
    expect(list).toHaveTextContent(
      "Dough (Wheat flour, Butter), Plums, Vanilla pod",
    );
    const emphasised = Array.from(list.querySelectorAll("strong")).map(
      (node) => node.textContent,
    );
    expect(emphasised).toEqual(["Wheat flour", "Butter"]);
    expect(
      screen.getByText(/Computed from the recipe and its ingredients' cards/),
    ).toBeInTheDocument();
  });

  it("says an ingredient with no product is missing from the list", async () => {
    serve({
      ...label,
      unchecked: [...label.unchecked, withNoProduct("Walnuts", "nuts")],
    });
    render(<LabelTab recipe={recipe} />);

    expect(await screen.findByTestId("maker-label-left-out")).toHaveTextContent(
      "Missing from this list: Walnuts.",
    );
  });

  it("names what it could not settle: unchecked and unweighed ingredients", async () => {
    serve(label);
    render(<LabelTab recipe={recipe} />);

    const doubts = await screen.findByTestId("maker-label-doubts");
    expect(doubts).toHaveTextContent(
      "Not checked for allergens yet: Vanilla pod",
    );
    expect(doubts).toHaveTextContent("so the list puts them last: Vanilla pod");
  });

  it("gives each allergen with the ingredients that bring it", async () => {
    serve(label);
    render(<LabelTab recipe={recipe} />);

    const allergens = await screen.findByTestId("maker-label-allergens");
    expect(allergens).toHaveTextContent("Gluten — from Wheat flour");
    expect(allergens).toHaveTextContent("Milk — from Butter");
    expect(
      screen.getByTestId("maker-label-may-contain-list"),
    ).toHaveTextContent("Nuts — from Plums");
  });

  it("declares per 100 g and leaves a figure an ingredient lacks unknown, naming it", async () => {
    serve(label);
    render(<LabelTab recipe={recipe} />);

    const table = await screen.findByTestId("maker-label-nutrition");
    expect(table).toHaveTextContent("Energy1,098 kJ / 263 kcal");
    expect(table).toHaveTextContent("of which saturatesnot known");
    expect(table).toHaveTextContent("Salt0 g");
    const missing = screen.getByTestId("maker-label-missing");
    expect(missing).toHaveTextContent("Plums has no figure for saturates");
    expect(missing).toHaveTextContent("Vanilla pod has no figures");
    expect(
      screen.getByText("Per 100 g of the 900 g one batch yields."),
    ).toBeInTheDocument();
  });

  it("titles each subject's frame on a phone", async () => {
    mockPhoneViewport();
    serve(label);
    render(<LabelTab recipe={recipe} />);

    const list = await screen.findByTestId("maker-label-list");
    expect(list.closest("section")).toContainElement(
      screen.getByRole("heading", {
        level: 2,
        name: "Ingredients, heaviest first",
      }),
    );
    expect(
      screen.getByTestId("maker-label-nutrition").closest("section"),
    ).not.toBeNull();
  });

  it("says there is no declaration when no ingredient carries a figure", async () => {
    serve({ ...label, nutrition: null });
    render(<LabelTab recipe={recipe} />);

    expect(
      await screen.findByTestId("maker-label-no-nutrition"),
    ).toBeInTheDocument();
  });
});

const CATEGORIES = [
  { id: "tools", name: "Tools", context_tag: "equipment" },
  { id: "dairy", name: "Dairy", context_tag: "cold_storage" },
].map((category) => ({ ...category, sort_order: 1, field_definitions: [] }));

const filedIn = (category_id: string | null) => ({
  category_id,
  location_id: null,
});

const notChecked = (
  name: string,
  own: string | null,
  ...usedIn: Array<string | null>
): LabelUnchecked => ({
  template_id: `tpl-${name}`,
  name,
  suggested_allergens: [],
  filed_in: [filedIn(own)],
  used_in: usedIn.map(filedIn),
});

/** An ingredient the recipe names without a product. */
function withNoProduct(
  name: string,
  ...suggested: LabelUnchecked["suggested_allergens"]
): LabelUnchecked {
  return {
    template_id: null,
    name,
    suggested_allergens: suggested,
    filed_in: [],
    used_in: [],
  };
}

/** A label no ingredient's card has said anything for. */
const silent = (...unchecked: LabelUnchecked[]): RecipeLabel => ({
  ...label,
  allergens: [],
  may_contain: [],
  unweighed: [],
  nutrition: null,
  unchecked,
});

const NAMES_NONE = "No ingredient's card names an allergen.";

describe("LabelTab, of what is not food", () => {
  function serveFiled(body: RecipeLabel) {
    serve(body);
    server.use(
      http.get("*/api/v1/categories", () =>
        HttpResponse.json(onePage(CATEGORIES)),
      ),
    );
  }

  it("says nothing of allergens for a shelf made with a screw", async () => {
    serveFiled(silent(notChecked("Screw", "tools", "tools")));
    render(<LabelTab recipe={recipe} />);

    expect(await screen.findByTestId("maker-label-list")).toBeInTheDocument();
    expect(screen.queryByTestId("maker-label-doubts")).toBeNull();
    expect(screen.queryByText(NAMES_NONE)).toBeNull();
    expect(screen.queryByText("Contains")).toBeNull();
    expect(screen.queryByTestId("maker-label-no-nutrition")).toBeNull();
  });

  it("names the flour of a gift basket and not its ribbon", async () => {
    serveFiled(
      silent(
        notChecked("Ribbon", "tools", "tools"),
        notChecked("Flour", "dairy", "tools"),
        notChecked("Paper cup", "tools", "dairy", "tools"),
      ),
    );
    render(<LabelTab recipe={recipe} />);

    const doubts = await screen.findByTestId("maker-label-doubts");
    expect(doubts).toHaveTextContent(
      /^Not checked for allergens yet: Flour; Paper cup$/,
    );
    expect(screen.queryByText(NAMES_NONE)).toBeNull();
  });

  it.each([
    ["the box of a cake", notChecked("Box", "tools", "dairy")],
    ["a part of what is filed nowhere", notChecked("Box", "tools", null)],
    ["an ingredient filed nowhere", notChecked("Box", null, "tools")],
  ])("still names %s, and gives no all-clear", async (_case, box) => {
    serveFiled(silent(box));
    render(<LabelTab recipe={recipe} />);

    expect(await screen.findByTestId("maker-label-doubts")).toHaveTextContent(
      "Box",
    );
    expect(screen.queryByText(NAMES_NONE)).toBeNull();
    expect(screen.queryByText("Contains")).toBeNull();
  });

  it("says no card names an allergen once every ingredient is checked", async () => {
    serveFiled(silent());
    render(<LabelTab recipe={recipe} />);

    expect(await screen.findByText(NAMES_NONE)).toBeInTheDocument();
    expect(screen.queryByTestId("maker-label-doubts")).toBeNull();
  });

  it("names an ingredient with no product beside a screw", async () => {
    serveFiled(
      silent(notChecked("Screw", "tools", "tools"), withNoProduct("Walnuts")),
    );
    render(<LabelTab recipe={recipe} />);

    expect(await screen.findByTestId("maker-label-doubts")).toHaveTextContent(
      /^Not checked for allergens yet: WalnutsMissing from this list: Walnuts\./,
    );
  });

  it("keeps what a card does say", async () => {
    serveFiled({
      ...silent(notChecked("Screw", "tools", "tools")),
      may_contain: label.may_contain,
      nutrition: label.nutrition,
    });
    render(<LabelTab recipe={recipe} />);

    expect(
      await screen.findByTestId("maker-label-may-contain-list"),
    ).toHaveTextContent("Nuts");
    expect(screen.getByTestId("maker-label-nutrition")).toBeInTheDocument();
    expect(screen.queryByText(NAMES_NONE)).toBeNull();
  });

  it("keeps the warning when the categories cannot be read", async () => {
    serve(silent(notChecked("Screw", "tools", "tools")));
    server.use(
      http.get("*/api/v1/categories", () =>
        HttpResponse.json({ detail: "down" }, { status: 500 }),
      ),
    );
    render(<LabelTab recipe={recipe} />);

    expect(
      await screen.findByTestId("maker-label-doubts", {}, { timeout: 5000 }),
    ).toHaveTextContent("Screw");
  });
});
