import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { PageHeaderShell } from "@/test/pageHeader";
import { mockPhoneViewport } from "@/test/viewport";
import { toast } from "sonner";
import userEvent from "@testing-library/user-event";
import { signInWith } from "@/test/auth";
import IngredientDefaultsPage from "./IngredientDefaultsPage";

const importMutate = vi.hoisted(() => vi.fn());
const createMutate = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    enabledModules: ["vision", "nutrition"],
    isModuleEnabled: () => true,
  }),
}));

vi.mock("@/modules/recipes/hooks/useIngredientDefaults", () => ({
  useIngredientDefaultsList: () => ({
    data: {
      items: [
        {
          id: "d1",
          organization_id: null,
          name: "Almonds",
          name_normalized: "almonds",
          lang: "en",
          calories_kcal: "579",
          protein_g: "21.2",
          fat_g: "49.9",
          carbs_g: "21.6",
          fiber_g: "12.5",
          sugar_g: "4.4",
          salt_g: null,
          source: "seed",
          is_system: true,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
      ],
      total: 1,
    },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useCreateIngredientDefault: () => ({
    mutateAsync: createMutate,
    isPending: false,
  }),
  useDeleteIngredientDefault: () => ({ mutateAsync: vi.fn() }),
  useImportIngredientDefaults: () => ({ mutateAsync: importMutate }),
}));

vi.mock("@/modules/recipes/api/recipes", () => ({
  recipesApi: { exportIngredientDefaults: vi.fn() },
}));

describe("IngredientDefaultsPage — a read-only account", () => {
  beforeEach(() => {
    signInWith(["recipes:read"]);
  });

  it("is not offered the override form, the import, or the row's writes", () => {
    render(<IngredientDefaultsPage />, { wrapper: PageHeaderShell });

    // Reading the dictionary is what the account may do.
    expect(screen.getByText("Almonds")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /add override/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/import csv\/json/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: /edit \(overrides only for your organization\)/i,
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/you can view this, not change it/i),
    ).toBeInTheDocument();
  });
});

describe("IngredientDefaultsPage — an account that may write", () => {
  beforeEach(() => {
    signInWith(["recipes:read", "recipes:write"]);
  });

  it("keeps the toolbar and the row's write controls", () => {
    render(<IngredientDefaultsPage />, { wrapper: PageHeaderShell });

    expect(
      screen.getByRole("button", { name: /add override/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/import csv\/json/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /edit \(overrides only for your organization\)/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/you can view this, not change it/i),
    ).not.toBeInTheDocument();
  });
});

describe("IngredientDefaultsPage — reading a nutrition table off a label", () => {
  async function openTheAddForm() {
    render(<IngredientDefaultsPage />, { wrapper: PageHeaderShell });
    await userEvent.click(
      screen.getByRole("button", { name: /add override/i }),
    );
  }

  it("is offered to an account that may read photographs", async () => {
    signInWith(["recipes:read", "recipes:write", "vision:extract"]);
    await openTheAddForm();

    expect(
      screen.getByRole("button", { name: /read from a label/i }),
    ).toBeInTheDocument();
  });

  it("is not offered without the photograph reader's permission", async () => {
    signInWith(["recipes:read", "recipes:write"]);
    await openTheAddForm();

    expect(
      screen.queryByRole("button", { name: /read from a label/i }),
    ).not.toBeInTheDocument();
  });
});

describe("IngredientDefaultsPage — a name of only spaces", () => {
  beforeEach(() => {
    signInWith(["recipes:read", "recipes:write"]);
    createMutate.mockReset();
    vi.mocked(toast.error).mockClear();
  });

  it("is refused before the request is sent", async () => {
    render(<IngredientDefaultsPage />, { wrapper: PageHeaderShell });
    await userEvent.click(
      screen.getByRole("button", { name: /add override/i }),
    );
    await userEvent.type(screen.getByLabelText("Ingredient name"), "   ");
    await userEvent.type(screen.getByLabelText("kcal"), "100");
    await userEvent.click(screen.getByRole("button", { name: /^save$/i }));

    // The sentence names the fields; the bare server message ("Should have
    // at least 1 character") named none.
    expect(toast.error).toHaveBeenCalledWith("Name and kcal are required.");
    expect(createMutate).not.toHaveBeenCalled();
  });
});

describe("IngredientDefaultsPage — the tally of an import", () => {
  beforeEach(() => {
    signInWith(["recipes:read", "recipes:write"]);
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.warning).mockClear();
  });

  async function importWith(tally: Record<string, number>) {
    importMutate.mockResolvedValue(tally);
    const { container } = render(<IngredientDefaultsPage />, {
      wrapper: PageHeaderShell,
    });
    const input = container.querySelector('input[type="file"]');
    await userEvent.upload(
      input as HTMLInputElement,
      new File(["name\nMillet"], "defaults.csv", { type: "text/csv" }),
    );
  }

  it("is a plain success while no row was lost", async () => {
    await importWith({
      created: 1,
      overridden: 0,
      updated: 0,
      unchanged: 0,
      errors: 0,
    });

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("is a warning once any row could not be imported", async () => {
    await importWith({
      created: 1,
      overridden: 0,
      updated: 0,
      unchanged: 0,
      errors: 2,
    });

    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("IngredientDefaultsPage on a phone", () => {
  beforeEach(() => {
    mockPhoneViewport();
  });

  it("opens a row on the figures it can override", async () => {
    signInWith(["recipes:read", "recipes:write"]);
    createMutate.mockResolvedValue({});
    const user = userEvent.setup();
    render(<IngredientDefaultsPage />, { wrapper: PageHeaderShell });

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Almonds" }));
    const fat = screen.getByLabelText("Fat (g)");
    expect(fat).toHaveValue(49.9);
    await user.clear(fat);
    await user.type(fat, "50");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(createMutate).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: "Almonds", fat_g: 50, salt_g: null }),
      ),
    );
  });

  it("opens a row on its figures for an account that only reads", async () => {
    signInWith(["recipes:read"]);
    const user = userEvent.setup();
    render(<IngredientDefaultsPage />, { wrapper: PageHeaderShell });

    await user.click(screen.getByRole("button", { name: "Almonds" }));
    expect(screen.getByText("12.5")).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add override" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the form, the import and the export in the page's header", async () => {
    signInWith(["recipes:read", "recipes:write"]);
    const user = userEvent.setup();
    render(<IngredientDefaultsPage />, { wrapper: PageHeaderShell });

    await user.click(screen.getByRole("button", { name: "Add override" }));
    expect(screen.getByLabelText(/Ingredient name/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /more/i }));
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
    const picker = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(() => {});
    await user.click(screen.getByRole("button", { name: "Import CSV/JSON" }));
    expect(picker).toHaveBeenCalledOnce();
    picker.mockRestore();
  });
});

describe("IngredientDefaultsPage table", () => {
  it("names every column header, the actions one included", () => {
    signInWith(["recipes:read", "recipes:write"]);
    render(<IngredientDefaultsPage />, { wrapper: PageHeaderShell });

    for (const header of screen.getAllByRole("columnheader")) {
      expect(header).toHaveAccessibleName();
    }
  });
});
