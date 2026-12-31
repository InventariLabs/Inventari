import type { ReactElement } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CookingMode, { buildSteps, type CookingModeProps } from "./CookingMode";
import type { RecipeIngredient } from "@/modules/recipes/types/core";

// Finishing a cook records its own history entry, so mounting the mode
// mounts a mutation — which needs a client to live in.
function withClient(ui: ReactElement) {
  return (
    <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
  );
}

function ingredient(overrides: Partial<RecipeIngredient>): RecipeIngredient {
  return {
    id: "i1",
    recipe_id: "r1",
    name: "Flour",
    template_id: null,
    ingredient_group_name: null,
    quantity: "2",
    uom_id: null,
    uom_symbol: "kg",
    is_optional: false,
    is_spice: false,
    picking_skip: null,
    sort_order: 0,
    calories_kcal_per_100g: null,
    display_text: null,
    original_quantity: null,
    original_unit_text: null,
    price: null,
    price_uom_id: null,
    price_currency: null,
    allergens: [],
    ...overrides,
  };
}

function baseProps(): Omit<CookingModeProps, "ingredients"> {
  return {
    recipeId: "r1",
    recipeName: "Test recipe",
    instructions: "1. Boil water\n2. Fry onions",
    onClose: vi.fn(),
  };
}

function renderCookingMode(instructions: string) {
  return render(
    withClient(
      <CookingMode
        recipeId="r1"
        recipeName="Test recipe"
        instructions={instructions}
        onClose={vi.fn()}
      />,
    ),
  );
}

describe("buildSteps — inline numbered steps", () => {
  it("splits inline '1. ... 2. ...' on one line into separate steps", () => {
    const steps = buildSteps(
      "1. Boil water. 2. Fry onions. 3. Add pasta. 4. Serve",
    );
    expect(steps).toHaveLength(4);
    expect(steps.map((s) => s.stepNumber)).toEqual([1, 2, 3, 4]);
    expect(steps[0].body).toContain("Boil water");
    expect(steps[1].body).toContain("Fry onions");
    expect(steps[3].body).toContain("Serve");
  });

  it("splits inline '1) ... 2) ...' style", () => {
    const steps = buildSteps("1) Heat the pan. 2) Add oil.");
    expect(steps).toHaveLength(2);
    expect(steps[1].body).toContain("Add oil");
  });

  it("does not split non-sequential numbers", () => {
    const steps = buildSteps("1. Boil water. 3. Fry onions.");
    expect(steps).toHaveLength(1);
  });

  it("does not treat mid-sentence numbers as step markers", () => {
    const steps = buildSteps("Bake at 200 degrees. 2. Serve hot.");
    expect(steps).toHaveLength(1);
  });

  it("still splits newline-numbered steps", () => {
    const steps = buildSteps("1. Boil water\n2. Fry onions");
    expect(steps.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps plain text as a single step", () => {
    const steps = buildSteps("Mix everything and serve warm.");
    expect(steps).toHaveLength(1);
  });

  it("does not treat markdown headings as steps", () => {
    const steps = buildSteps("## Przygotowanie\n1. Krok\n2. Krok");
    expect(steps).toHaveLength(2);
    expect(steps.map((s) => s.stepNumber)).toEqual([1, 2]);
    expect(steps[0].body).toBe("Krok");
    expect(steps[1].body).toBe("Krok");
  });

  it("skips a heading between numbered steps", () => {
    const steps = buildSteps("1. Krok\n## Gotowanie\n2. Krok");
    expect(steps).toHaveLength(2);
    expect(steps.map((s) => s.stepNumber)).toEqual([1, 2]);
  });
});

/**
 * The recipe form promises "one step per line (or numbering: 1. 2. 3.)".
 * Three ways of writing the same instructions, one contract: what the form
 * asked for is what the reader gets.
 */
describe("buildSteps — one step per line", () => {
  it("splits plain lines, as the form's hint promises", () => {
    const steps = buildSteps(
      "Wymieszaj składniki\nOdstaw na 12 godzin\nPiecz 40 minut",
    );
    expect(steps).toHaveLength(3);
    expect(steps[1].body).toBe("Odstaw na 12 godzin");
  });

  it("lets a blank line group lines into one step", () => {
    // A blank line is the author grouping deliberately; that wins over the
    // per-line rule, so a wrapped paragraph stays a single step.
    const steps = buildSteps(
      "Wymieszaj składniki\naż będą gładkie\n\nPiecz 40 minut",
    );
    expect(steps).toHaveLength(2);
    expect(steps[0].body).toContain("aż będą gładkie");
  });

  it("still prefers explicit numbering over line breaks", () => {
    const steps = buildSteps("1. Wymieszaj\n2. Odstaw\n3. Piecz");
    expect(steps).toHaveLength(3);
    expect(steps.map((s) => s.stepNumber)).toEqual([1, 2, 3]);
  });
});

describe("CookingMode ingredients panel", () => {
  it("hides the ingredient list by default and expands on toggle", () => {
    render(
      withClient(
        <CookingMode
          {...baseProps()}
          ingredients={[
            ingredient({}),
            ingredient({
              id: "i2",
              name: "Milk",
              quantity: "0.5",
              uom_symbol: "l",
            }),
          ]}
        />,
      ),
    );
    expect(screen.queryByText("Flour")).not.toBeInTheDocument();
    expect(screen.queryByText("Milk")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /ingredients/i }));
    expect(screen.getByText("Flour")).toBeInTheDocument();
    expect(screen.getByText("Milk")).toBeInTheDocument();
    expect(screen.getByText(/2\s*kg/)).toBeInTheDocument();
    expect(screen.getByText(/0\.5\s*l/)).toBeInTheDocument();
  });

  it("does not render the panel without ingredients", () => {
    render(withClient(<CookingMode {...baseProps()} />));
    expect(
      screen.queryByRole("button", { name: /ingredients/i }),
    ).not.toBeInTheDocument();
  });

  it("renders string-serialized Decimal quantities without crashing", () => {
    // Live API sends quantity as a string ("2.5"); unit mocks used numbers.
    render(
      withClient(
        <CookingMode
          {...baseProps()}
          ingredients={[ingredient({ quantity: "2.5" })]}
        />,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /ingredients/i }));
    expect(screen.getByText(/2\.5\s*kg/)).toBeInTheDocument();
  });
});

describe("CookingMode timer detection — Polish declined forms", () => {
  it("detects 'minucie' (locative)", () => {
    renderCookingMode("Smaż po 1 minucie, aż będzie złote.");
    expect(screen.getByText(/Timer — 1:00/)).toBeInTheDocument();
  });

  it("detects 'minuty' (genitive)", () => {
    renderCookingMode("Piecz przez 2 minuty, aż się zrumieni.");
    expect(screen.getByText(/Timer — 2:00/)).toBeInTheDocument();
  });

  it("detects 'minutach' (locative plural)", () => {
    renderCookingMode("Gotuj po 5 minutach na parze.");
    expect(screen.getByText(/Timer — 5:00/)).toBeInTheDocument();
  });

  it("detects 'godzinę' (accusative)", () => {
    renderCookingMode("Dusić przez 1 godzinę pod przykryciem.");
    expect(screen.getByText(/Timer — 1:00:00/)).toBeInTheDocument();
  });

  it("still detects English forms", () => {
    renderCookingMode("Simmer for 3 minutes and 30 seconds.");
    expect(screen.getByText(/Timer — 3:00/)).toBeInTheDocument();
  });

  it("still detects range timers ('2-3 minuty')", () => {
    renderCookingMode("Smaż przez 2-3 minuty z każdej strony.");
    expect(screen.getByText(/Timer — 2:00/)).toBeInTheDocument();
  });
});

describe("CookingMode timer detection — the unit next to the number", () => {
  it.each([
    ["Simmer with water for 10 minutes", "10:00"],
    ["1. **Prepare the dough:** Knead for 10 minutes", "10:00"],
    ["Boil with salt for 30 seconds", "0:30"],
    ["Rest a minute, then bake for 2 hours", "2:00:00"],
    ["Cook with the lid on for 2 h", "2:00:00"],
    ["Bake for 25 minutes", "25:00"],
  ])("reads '%s' as %s", (instructions, time) => {
    renderCookingMode(instructions);
    expect(screen.getByText(`Timer — ${time}`)).toBeInTheDocument();
  });
});

describe("CookingMode dialog semantics", () => {
  it("exposes the overlay as a modal dialog named after the recipe", () => {
    renderCookingMode("1. Boil water\n2. Fry onions");
    const dialog = screen.getByRole("dialog", { name: "Test recipe" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
  });

  // The card is focusable, clickable and handles Enter/Space, so it announces
  // itself as a button. `group` is a non-interactive role and told a screen
  // reader the opposite of what the element does.
  it("labels every step card and announces it as interactive", () => {
    renderCookingMode("1. Boil water\n2. Fry onions");
    expect(screen.getByRole("button", { name: "Step 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Step 2" })).toBeInTheDocument();
  });

  it("marks the active step for assistive technology", () => {
    renderCookingMode("1. Boil water\n2. Fry onions");
    expect(screen.getByRole("button", { name: "Step 1" })).toHaveAttribute(
      "aria-current",
      "step",
    );
    expect(screen.getByRole("button", { name: "Step 2" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("activates a step card from the keyboard", () => {
    const { unmount } = renderCookingMode("1. Boil water\n2. Fry onions");
    const step2 = screen.getByRole("button", { name: "Step 2" });
    fireEvent.keyDown(step2, { key: "Enter" });
    expect(step2).toHaveAttribute("aria-current", "step");

    unmount();
    renderCookingMode("1. Boil water\n2. Fry onions");
    const step2Again = screen.getByRole("button", { name: "Step 2" });
    fireEvent.keyDown(step2Again, { key: " " });
    expect(step2Again).toHaveAttribute("aria-current", "step");
  });
});

describe("CookingMode kitchen ergonomics", () => {
  it("renders the active step heading large enough to read from a distance", () => {
    renderCookingMode("1. Boil water\n2. Fry onions");
    // A Markdown step's paragraph takes its size from the block around it.
    expect(screen.getByText("Boil water").closest(".text-2xl")).not.toBeNull();
  });

  it("renders inline-numbered step bodies large in the active step", () => {
    renderCookingMode("1. Boil water. 2. Fry onions.");
    const activeBody = screen.getByText("Boil water");
    expect(activeBody).toHaveClass("text-2xl");
  });

  it("renders paragraph-split step bodies large in the active step", () => {
    renderCookingMode("Mix everything.\n\nServe warm.");
    const activeBody = screen.getByText("Mix everything.");
    expect(activeBody).toHaveClass("text-2xl");
  });

  it("renders a single-paragraph instruction large in the active step", () => {
    renderCookingMode("Mix everything and serve warm.");
    const activeBody = screen.getByText("Mix everything and serve warm.");
    expect(activeBody).toHaveClass("text-2xl");
  });

  it("gives the navigation buttons at least 48px height", () => {
    renderCookingMode("1. Boil water\n2. Fry onions");
    const next = screen.getByRole("button", { name: /next/i });
    expect(next).toHaveClass("h-control-lg");
  });
});

describe("CookingMode — a chosen substitute", () => {
  it("lists the substitute, and says what it stands in for", () => {
    render(
      withClient(
        <CookingMode
          {...baseProps()}
          ingredients={[
            ingredient({ id: "i1", name: "Parmesan" }),
            ingredient({ id: "i2", name: "Salt" }),
          ]}
          substitutes={{ i1: "Gouda" }}
        />,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /ingredients/i }));

    expect(
      screen
        .getAllByRole("listitem")
        .map((item) => item.firstChild?.textContent),
    ).toEqual(["Goudainstead of: Parmesan", "Salt"]);
  });

  it("puts the word that they are not known above the list", () => {
    render(
      withClient(
        <CookingMode
          {...baseProps()}
          ingredients={[ingredient({ id: "i1", name: "Parmesan" })]}
          substitutesNotice={<span>not checked</span>}
        />,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /ingredients/i }));

    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("not checked");
  });
});

describe("CookingMode — ingredient groups", () => {
  it("lists each group's lines under its heading", () => {
    render(
      withClient(
        <CookingMode
          {...baseProps()}
          ingredients={[
            ingredient({ id: "i1", name: "Salt" }),
            ingredient({ id: "i2", name: "Flour", section_name: "Dough" }),
          ]}
        />,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /Ingredients/ }));

    const heading = screen.getByRole("heading", { name: "Dough" });
    const list = heading.closest("ul")!;
    expect(
      Array.from(list.children, (item) => item.firstElementChild?.textContent),
    ).toEqual(["Salt", "Dough", "Flour"]);
  });
});

describe("CookingMode — Markdown recipes", () => {
  /** The dialog's text is all that is read on screen, markup included. */
  const shown = () => screen.getByRole("dialog").textContent ?? "";
  const cards = () => screen.getAllByRole("button", { name: /^Step \d+$/ });

  it("renders a step as the recipe page does, with no raw markup", () => {
    renderCookingMode(
      "## Method\n\n1. **Fry the sausage:** Heat *oil* in a [pan](https://example.com/pan).\n   - slice it\n   - brown it\n2. Serve\n\n   ### On the side\n\n   Bread.",
    );
    expect(shown()).not.toMatch(/[*#]|\]\(|- /);
    expect(screen.getByText("Fry the sausage:").tagName).toBe("STRONG");
    expect(screen.getByRole("link", { name: "pan" })).toHaveAttribute(
      "href",
      "https://example.com/pan",
    );
    expect(screen.getByText("brown it").tagName).toBe("LI");
    expect(screen.getByRole("heading", { name: "Method" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "On the side" }),
    ).toBeInTheDocument();
    expect(cards()).toHaveLength(2);
  });

  it("keeps the sections after the steps out of the steps", () => {
    renderCookingMode(
      "## Sposób przygotowania\n\n1. Ugotuj ryż.\n2. Podawaj.\n\n## Wskazówki\n\n- Ryż opłucz.\n\n## Przechowywanie\n\nDo 3 dni w lodówce.",
    );
    expect(cards()).toHaveLength(2);
    expect(cards()[1]).not.toHaveTextContent(/Ryż opłucz|lodówce/);
    for (const name of ["Wskazówki", "Przechowywanie"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getByText("Do 3 dni w lodówce.")).toBeInTheDocument();
  });

  it("keeps the notes of a recipe without numbers out of the steps", () => {
    renderCookingMode(
      "## Przygotowanie\n\nPodgrzej **olej**.\n\nDodaj cebulę.\n\n## Wskazówki\n\n- Ryż opłucz.\n\n### Na ostro\n\nDodaj chili.\n\n## Przechowywanie\n\nDo 3 dni w lodówce.",
    );
    expect(cards()).toHaveLength(2);
    for (const name of ["Wskazówki", "Na ostro", "Przechowywanie"]) {
      const heading = screen.getByRole("heading", { name });
      expect(heading.closest('[role="button"]')).toBeNull();
    }
    expect(screen.getByText("Ryż opłucz.").tagName).toBe("LI");
  });

  it.each([
    [
      "sections that are all cooked",
      "## Dough\nKnead.\n## Filling\nMash.\n## Serving\nSlice.",
      ["Knead.", "Mash.", "Slice."],
      undefined,
    ],
    [
      "notes between two cooked sections",
      "## Dough\n\nKnead.\n\n## Tips & variations\n\nRest it.\n\n## Filling\n\nMash.",
      ["Knead.", "Mash."],
      "## Tips & variations\n\nRest it.",
    ],
    [
      "numbered notes under steps without numbers",
      "## Method\n\nHeat oil.\n\nAdd onions.\n\n## Tips\n\n1. Salt late.",
      ["Heat oil.", "Add onions."],
      "## Tips\n\n1. Salt late.",
    ],
    [
      "numbered notes under numbered steps",
      "1. Boil.\n2. Fry.\n\n## Tips\n\n1. Salt late.",
      ["Boil.", "Fry."],
      "## Tips\n\n1. Salt late.",
    ],
    [
      "one step per line above the notes",
      "Heat oil\nAdd onions\n\n## Chef’s notes:\n\nSalt late.",
      ["Heat oil", "Add onions"],
      "## Chef’s notes:\n\nSalt late.",
    ],
    [
      "notes titled in bold, or with a colon",
      "1. Boil.\n2. Fry.\n\n**Tips**\n\n- Salt late.\n\nStorage:\n\nThree days.",
      ["Boil.", "Fry."],
      "**Tips**\n\n- Salt late.\n\nStorage:\n\nThree days.",
    ],
    [
      "a cooked section after notes titled in bold",
      "Knead.\n\n**Tips:**\n\nRest it.\n\n## Filling\n\nMash.",
      ["Knead.", "Mash."],
      "**Tips:**\n\nRest it.",
    ],
    [
      "a step that opens with a word of the notes",
      "## Tip the dough out\n\nFold it.\n\nNote the colour.",
      ["Fold it.", "Note the colour."],
      undefined,
    ],
    [
      "nothing but notes",
      "## Notes\n\nMix.\n\nBake.",
      ["Mix.", "Bake."],
      undefined,
    ],
  ])("tells steps from notes: %s", (_case, text, bodies, notes) => {
    const blocks = buildSteps(text);
    const steps = blocks.filter((b) => b.type === "step");
    expect(steps.map((s) => s.body)).toEqual(bodies);
    expect(blocks.find((b) => b.type === "text")?.body).toBe(notes);
  });

  it("puts a heading above the step it opens, and keeps loose text with its step", () => {
    const steps = buildSteps(
      "Serves four.\n\n1. Mix.\n\nUse a big bowl.\n\n## Baking\n\n2. Bake.",
    );
    expect(steps.map((s) => [s.lead, s.body])).toEqual([
      ["Serves four.", "Mix.\n\nUse a big bowl."],
      ["## Baking", "Bake."],
    ]);
  });

  it("splits a recipe without numbers into its paragraphs and bullets", () => {
    const steps = buildSteps(
      "## Method\n\nHeat **oil** in a wide pan and wait.\n\n- Add onions\n- Serve",
    );
    expect(steps.map((s) => s.body)).toEqual([
      "Heat **oil** in a wide pan and wait.",
      "Add onions",
      "Serve",
    ]);
  });

  it("keeps one step per line when a line carries emphasis", () => {
    const steps = buildSteps("Heat **oil**\nAdd onions\nServe");
    expect(steps.map((s) => s.body)).toEqual([
      "Heat **oil**",
      "Add onions",
      "Serve",
    ]);
  });

  it("does not let sentences ending before a number swallow the sections", () => {
    const steps = buildSteps("1. Boil.\n2. Fry.\n\n## Tips\n\n- Salt late.");
    expect(steps.map((s) => [s.type, s.body])).toEqual([
      ["step", "Boil."],
      ["step", "Fry."],
      ["text", "## Tips\n\n- Salt late."],
    ]);
  });

  it("keeps a reference link whole in the step that uses it", () => {
    renderCookingMode(
      "1. Read [the guide][g].\n2. Serve.\n\n[g]: https://example.com/g",
    );
    expect(screen.getByRole("link", { name: "the guide" })).toHaveAttribute(
      "href",
      "https://example.com/g",
    );
  });

  it("offers the timer when emphasis parts the number from its unit", () => {
    renderCookingMode("1. Simmer for **20** minutes.\n2. Serve.");
    expect(screen.getByRole("button", { name: /20:00/ })).toBeInTheDocument();
  });

  it("leaves Enter on a control inside a card to that control", () => {
    renderCookingMode("1. Simmer for 2 minutes.\n2. Serve.");
    const timer = screen.getByRole("button", { name: /2:00/ });
    // fireEvent returns false when the default action was cancelled.
    expect(fireEvent.keyDown(timer, { key: "Enter" })).toBe(true);
  });
});
