import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { Route, Routes, useLocation } from "react-router-dom";
import { toast } from "sonner";
import i18next from "i18next";
import { renderRouted, screen, waitFor, fireEvent } from "@/test/utils";
import { signInWith, signOut } from "@/test/auth";
import { server } from "@/test/mocks/server";
import { tokenStore } from "@/lib/api/client";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import RecipeEditorPage from "./RecipeEditorPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// jsdom has no canvas, so the real compressor never settles.
vi.mock("@/lib/imageUtils", () => ({
  compressImage: (file: File) => Promise.resolve(file),
  prepareImageUpload: (file: File) => Promise.resolve(file),
}));

const ID = "11111111-1111-4111-8111-111111111111";

const line = (id: string, name: string, sort_order: number) => ({
  id,
  recipe_id: ID,
  name,
  template_id: null,
  ingredient_group_name: null,
  quantity: 200,
  uom_id: "uom-g",
  uom_symbol: "g",
  is_optional: false,
  is_spice: false,
  picking_skip: null,
  sort_order,
  calories_kcal_per_100g: null,
  display_text: null,
  original_quantity: null,
  original_unit_text: null,
  price: null,
  price_uom_id: null,
  price_currency: null,
  allergens: [],
});

const stored = {
  id: ID,
  organization_id: "org-1",
  created_by: "user-1",
  name: "Pasta Carbonara",
  description: null,
  instructions: "Boil.\n\nMix.",
  servings: 2,
  prep_time_minutes: 20,
  image_url: null,
  source_url: null,
  tags: [],
  is_favorite: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  allergens: [],
  ingredients: [line("ing-1", "Flour", 0), line("ing-2", "Eggs", 1)],
};

const saved: Record<string, unknown>[] = [];

function Elsewhere() {
  return <p>at {useLocation().pathname}</p>;
}

const setHeader = vi.fn();

function open(address: string) {
  return renderRouted(
    <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
      <Routes>
        <Route path="/recipes/new" element={<RecipeEditorPage />} />
        <Route path="/recipes/:id/edit" element={<RecipeEditorPage />} />
        <Route path="*" element={<Elsewhere />} />
      </Routes>
    </PageHeaderContext.Provider>,
    { address },
  );
}

const save = () =>
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

describe("RecipeEditorPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saved.length = 0;
    signInWith(["recipes:read", "recipes:write"]);
    server.use(
      http.get(`/api/v1/recipes/${ID}`, () => HttpResponse.json(stored)),
      http.put(`/api/v1/recipes/${ID}`, async ({ request }) => {
        saved.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(stored);
      }),
    );
  });

  afterEach(() => signOut());

  it("opens the stored recipe and saves every line with its id", async () => {
    open(`/recipes/${ID}/edit`);
    fireEvent.change(await screen.findByDisplayValue("Pasta Carbonara"), {
      target: { value: "Carbonara" },
    });
    save();

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({
      name: "Carbonara",
      instructions: "Boil.\n\nMix.",
      ingredients: [
        expect.objectContaining({ id: "ing-1", name: "Flour" }),
        expect.objectContaining({ id: "ing-2", name: "Eggs" }),
      ],
    });
    expect(await screen.findByText(`at /recipes/${ID}`)).toBeInTheDocument();
  });

  it("writes nothing when nothing was changed", async () => {
    open(`/recipes/${ID}/edit`);
    await screen.findByDisplayValue("Pasta Carbonara");
    save();

    expect(await screen.findByText(`at /recipes/${ID}`)).toBeInTheDocument();
    expect(saved).toHaveLength(0);
  });

  it.each([
    ["/recipes/new", { backTo: "/recipes", backLabel: undefined }],
    [
      `/recipes/${ID}/edit`,
      { backTo: `/recipes/${ID}`, backLabel: "Pasta Carbonara" },
    ],
  ])("hands the header the level above %s", async (address, level) => {
    open(address);
    await screen.findByRole("button", { name: "Save" });
    expect(setHeader).toHaveBeenLastCalledWith({ untitled: true, ...level });
  });

  it.each([
    ["/recipes/new", "New Recipe"],
    [`/recipes/${ID}/edit`, "Edit Recipe"],
  ])("names the page at %s with a heading", async (address, name) => {
    open(address);

    expect(await screen.findByRole("heading", { name })).toBeInTheDocument();
  });

  it("sends a reader back to the recipe", async () => {
    signInWith(["recipes:read"]);
    open(`/recipes/${ID}/edit`);

    expect(await screen.findByText(`at /recipes/${ID}`)).toBeInTheDocument();
  });

  it("says a recipe that is not there was not found", async () => {
    open("/recipes/nonsense/edit");

    expect(await screen.findByText("Recipe not found")).toBeInTheDocument();
  });

  it("does not say a recipe was not saved when only its photo was refused by an ended session", async () => {
    // The recipe is created first and its photo goes up after, so a session
    // that ends in between must not invite a second, duplicate recipe.
    server.use(
      http.post("/api/v1/recipes", () =>
        HttpResponse.json({ id: "new-1", name: "Soup" }, { status: 201 }),
      ),
      http.post("/api/v1/recipes/:id/image", () =>
        HttpResponse.json({ detail: "expired" }, { status: 401 }),
      ),
      http.post(
        "*/api/v1/auth/refresh",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    tokenStore.set("expired-token");

    open("/recipes/new");
    fireEvent.change(await screen.findByLabelText(/^Recipe name/), {
      target: { value: "Soup" },
    });
    fireEvent.change(document.getElementById("recipe-form-image")!, {
      target: {
        files: [new File(["photo"], "soup.jpg", { type: "image/jpeg" })],
      },
    });
    save();

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const shown = vi.mocked(toast.error).mock.calls.map(([m]) => String(m));
    expect(shown).not.toContain(i18next.t("common:errors.sessionEnded"));
    expect(shown).not.toContain("Failed to save recipe");
    expect(toast.success).toHaveBeenCalled();
  });
});
