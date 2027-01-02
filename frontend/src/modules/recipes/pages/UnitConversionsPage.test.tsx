import { beforeEach, describe, it, expect, onTestFinished, vi } from "vitest";
import { fireEvent, render, screen, within, act } from "@testing-library/react";
import { PageHeaderShell } from "@/test/pageHeader";
import { signInWith } from "@/test/auth";
import { mockPhoneViewport } from "@/test/viewport";
import { AxiosError, type AxiosResponse } from "axios";
import { toast } from "sonner";
import { SUPPORTED_LANGUAGES } from "@/i18n/languages";
import i18n from "@/i18n/config";
import UnitConversionsPage from "./UnitConversionsPage";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const conversionsMock = vi.hoisted(() => ({
  rows: [] as unknown[],
  failure: null as Error | null,
}));
const mutations = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));

const SYSTEM_ROW = {
  id: "s1",
  lang: "en",
  ingredient_key: "dried_fruit",
  ingredient_name: "Dried fruit",
  source_unit: "cup",
  metric_quantity: 150,
  metric_unit: "g",
  category: "dry",
  is_system: true,
};

const CUSTOM_ROW = {
  id: "c1",
  lang: "en",
  ingredient_key: "my-house-mix",
  ingredient_name: "My house mix",
  source_unit: "tbsp",
  metric_quantity: 12,
  metric_unit: "g",
  category: "dry",
  is_system: false,
};

vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => true,
  useCanManage: () => true,
}));

vi.mock("@/modules/shared/hooks/useUoms", () => ({
  useFlatUoms: () => ({
    data: [
      { id: "u-cup", symbol: "cup" },
      { id: "u-tbsp", symbol: "tbsp" },
    ],
  }),
}));

vi.mock("../hooks/useUnitConversions", () => ({
  useUnitConversions: () => ({
    data: conversionsMock.failure ? undefined : conversionsMock.rows,
    isLoading: false,
    isError: conversionsMock.failure !== null,
    error: conversionsMock.failure,
    refetch: vi.fn(),
  }),
  useCreateUnitConversion: () => ({ mutateAsync: mutations.create }),
  useUpdateUnitConversion: () => ({ mutateAsync: mutations.update }),
  useDeleteUnitConversion: () => ({ mutateAsync: mutations.remove }),
}));

describe("UnitConversionsPage — technical keys stay out of the table", () => {
  beforeEach(() => {
    conversionsMock.rows = [SYSTEM_ROW, CUSTOM_ROW];
  });

  it("shows the name alone, with no parenthesised key", () => {
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });
    expect(screen.getByText("Dried fruit")).toBeInTheDocument();
    expect(screen.getByText("My house mix")).toBeInTheDocument();
    expect(screen.queryByText(/dried_fruit/)).not.toBeInTheDocument();
    expect(screen.queryByText(/my-house-mix/)).not.toBeInTheDocument();
  });
});

describe("UnitConversionsPage — decimal marks", () => {
  it("prints a half gram with the Polish comma", async () => {
    conversionsMock.rows = [{ ...SYSTEM_ROW, metric_quantity: "0.500" }];
    await act(async () => {
      await i18n.changeLanguage("pl");
    });
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });

    expect(screen.getByText("0,5 g")).toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage("en");
    });
  });
});

describe("UnitConversionsPage — the empty table explains itself", () => {
  it("keeps the explanation out of the title", () => {
    conversionsMock.rows = [];
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });

    const empty = screen.getByTestId("empty-state");
    expect(within(empty).getByText("No conversions found")).toBeInTheDocument();
    expect(
      within(empty).getByText(
        "Add one above, or change the search to see every conversion.",
      ),
    ).toBeInTheDocument();
  });
});

const commonLocales = import.meta.glob<{ units: Record<string, string> }>(
  "../../../i18n/locales/*/common.json",
  { eager: true, import: "default" },
);

describe("UnitConversionsPage — seeded source units", () => {
  // The source units the recipes module seeds its default conversions with.
  const seeded = [
    "cup",
    "tablespoon",
    "teaspoon",
    "clove",
    "pinch",
    "cube",
    "sheet",
  ];

  it.each(SUPPORTED_LANGUAGES)("names every one in %s", (lang) => {
    const units =
      commonLocales[`../../../i18n/locales/${lang}/common.json`]!.units;
    for (const unit of seeded) expect(units[unit], unit).toBeTruthy();
  });

  it("calls the 250 ml cup a szklanka in Polish", () => {
    const units = commonLocales["../../../i18n/locales/pl/common.json"]!.units;
    expect(units.cup).toBe("szklanka");
  });
});

/** The refusal FastAPI sends for one body field. */
const refusedField = (field: string, msg: string) =>
  new AxiosError("refused", "ERR_BAD_REQUEST", undefined, undefined, {
    status: 422,
    data: { detail: [{ loc: ["body", field], msg, type: "value_error" }] },
  } as AxiosResponse);

describe("UnitConversionsPage — a refused save names its field", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    conversionsMock.rows = [CUSTOM_ROW];
  });

  const type = (label: RegExp | string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  const openAddForm = () => {
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });
    fireEvent.click(screen.getByRole("button", { name: "Add conversion" }));
  };

  it("leads the server's sentence with the field of an added row", async () => {
    mutations.create.mockRejectedValue(
      refusedField("metric_quantity", "Must be greater than 0"),
    );
    openAddForm();
    type(/^Display name/, "Flour");
    type(/^Source unit/, "cup");
    type(/^Metric quantity/, "-1");
    fireEvent.click(
      screen.getAllByRole("button", { name: "Add conversion" }).at(-1)!,
    );

    await vi.waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Metric quantity: Must be greater than 0",
      ),
    );
  });

  it("names the field an added row leaves empty", () => {
    openAddForm();
    type(/^Source unit/, "cup");
    type(/^Metric quantity/, "5");
    fireEvent.click(
      screen.getAllByRole("button", { name: "Add conversion" }).at(-1)!,
    );

    expect(toast.error).toHaveBeenCalledWith("Display name: Required");
    expect(mutations.create).not.toHaveBeenCalled();
  });

  it("leads the server's sentence with the field of an edited row", async () => {
    mutations.update.mockRejectedValue(
      refusedField("metric_quantity", "Must be greater than 0"),
    );
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });
    fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Metric quantity: Must be greater than 0",
      ),
    );
  });

  it("asks for an added row's amount once it is cleared", () => {
    openAddForm();
    type(/^Display name/, "Flour");
    type(/^Source unit/, "cup");
    type(/^Metric quantity/, "5");
    type(/^Metric quantity/, "");
    fireEvent.click(
      screen.getAllByRole("button", { name: "Add conversion" }).at(-1)!,
    );

    expect(toast.error).toHaveBeenCalledWith("Metric quantity: Required");
    expect(mutations.create).not.toHaveBeenCalled();
  });

  it("names the quantity an edited row leaves empty", () => {
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });
    fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(toast.error).toHaveBeenCalledWith("Metric quantity: Required");
    expect(mutations.update).not.toHaveBeenCalled();
  });
});

describe("UnitConversionsPage — the edit row stays level and in view", () => {
  beforeEach(() => {
    conversionsMock.rows = [CUSTOM_ROW];
  });

  it("keeps the value field and its unit select in one non-wrapping line", () => {
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });
    fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));

    const value = screen.getByRole("spinbutton");
    const unit = screen.getByRole("combobox");
    const valueWrapper = value.parentElement!.parentElement!;
    const unitWrapper = unit.parentElement!.parentElement!;
    const line = valueWrapper.parentElement!;

    expect(line).toHaveClass("flex-nowrap");
    expect(line).not.toHaveClass("flex-wrap");
    expect(valueWrapper).toHaveClass("w-[4.125rem]");
    expect(unitWrapper).toHaveClass("w-[3.625rem]");
  });

  it("drops the fixed table width and folds the wide columns on a phone", () => {
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });

    expect(screen.getByRole("table")).not.toHaveClass("min-w-[34rem]");
    for (const name of ["Source unit", "Source"]) {
      const header = screen.getByRole("columnheader", { name });
      expect(header).toHaveClass("hidden");
      expect(header).toHaveClass("sm:table-cell");
    }
  });

  it("folds each row's System or Custom badge under its name on a phone", () => {
    conversionsMock.rows = [SYSTEM_ROW, CUSTOM_ROW];
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });

    for (const [name, badge] of [
      ["Dried fruit", "System"],
      ["My house mix", "Custom"],
    ] as const) {
      const row = screen.getByText(name).closest("tr")!;
      const cells = within(row).getAllByRole("cell");
      const folded = within(cells[0]).getByText(badge);
      expect(folded.parentElement).toHaveClass("sm:hidden");
      expect(within(cells[3]).getByText(badge)).toBeInTheDocument();
    }
  });
});

describe("UnitConversionsPage on a phone", () => {
  beforeEach(() => {
    mockPhoneViewport();
    conversionsMock.rows = [SYSTEM_ROW, CUSTOM_ROW];
    mutations.update.mockReset().mockResolvedValue({});
  });

  it("opens a row on its fields and saves them", async () => {
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const row = screen.getByRole("button", { name: "Dried fruit" });
    expect(row.closest("li")).toHaveTextContent("150 g");
    expect(row.closest("li")).toHaveTextContent("System");

    fireEvent.click(row);
    // The system's own figures have nothing to delete or restore.
    expect(
      screen.queryByRole("button", { name: "Delete" }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Metric quantity"), {
      target: { value: "155" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(mutations.update).toHaveBeenCalledWith({
      id: "s1",
      data: {
        ingredient_name: "Dried fruit",
        metric_quantity: 155,
        metric_unit: "g",
      },
    });
  });

  it("offers deleting in the organization's own row, once open", () => {
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });
    expect(
      screen.queryByRole("button", { name: "Delete" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "My house mix" }));
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("opens the add form from the page's header", () => {
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });
    fireEvent.click(screen.getByRole("button", { name: "Add conversion" }));
    expect(screen.getByLabelText(/Display name/)).toBeInTheDocument();
  });
});

describe.each(["desktop", "phone"])(
  "UnitConversionsPage — deleting an own conversion on a %s",
  (viewport) => {
    beforeEach(() => {
      vi.clearAllMocks();
      if (viewport === "phone") mockPhoneViewport();
      conversionsMock.rows = [{ ...CUSTOM_ROW, organization_id: "org-1" }];
      mutations.remove.mockReset().mockResolvedValue(undefined);
    });

    const pressDelete = () => {
      render(<UnitConversionsPage />, { wrapper: PageHeaderShell });
      if (viewport === "phone")
        fireEvent.click(screen.getByRole("button", { name: "My house mix" }));
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      return screen.getByRole("alertdialog");
    };

    it("asks first, naming the conversion, and keeps it on cancel", () => {
      const dialog = pressDelete();

      expect(dialog).toHaveTextContent("My house mix");
      expect(dialog).toHaveTextContent("tbsp");
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(mutations.remove).not.toHaveBeenCalled();
    });

    it("deletes once confirmed", async () => {
      const dialog = pressDelete();
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
      });

      expect(mutations.remove).toHaveBeenCalledWith("c1");
      expect(toast.success).toHaveBeenCalledWith("Conversion deleted.");
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("stays open with the reason when the delete is refused", async () => {
      mutations.remove.mockRejectedValue(new Error("offline"));
      const dialog = pressDelete();
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
      });

      expect(screen.getByRole("alertdialog")).toContainElement(
        within(dialog).getByRole("alert"),
      );
      expect(toast.success).not.toHaveBeenCalled();
    });
  },
);

describe("UnitConversionsPage — a failed read", () => {
  it("says it failed instead of claiming there are no conversions", () => {
    conversionsMock.failure = new Error("offline");
    onTestFinished(() => {
      conversionsMock.failure = null;
    });
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByTestId("empty-state")).not.toBeInTheDocument();
  });
});

describe("UnitConversionsPage table", () => {
  it("names every column header, the actions one included", () => {
    signInWith(["recipes:read", "recipes:write"]);
    conversionsMock.rows = [SYSTEM_ROW, CUSTOM_ROW];
    render(<UnitConversionsPage />, { wrapper: PageHeaderShell });

    for (const header of screen.getAllByRole("columnheader")) {
      expect(header).toHaveAccessibleName();
    }
  });
});
