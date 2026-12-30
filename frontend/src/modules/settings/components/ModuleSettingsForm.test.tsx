import type { ReactElement } from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { AxiosError } from "axios";
import { toast } from "sonner";
import { QueryWrapper } from "@/test/queryWrapper";
import { signInWith, signOut } from "@/test/auth";
import { ModuleSettingsForm } from "./ModuleSettingsForm";
import { useModuleSettings } from "@/modules/settings/hooks/useModuleSettings";
import { PageSaveProvider, usePageSave } from "@/module-sdk";
import { useFormGuardStore } from "@/store/formGuardStore";
import type { ModuleSettingsSchema } from "@/lib/api/modules";

// Saving module settings is `admin:access` on the API — the form asks for it.
beforeEach(() => signInWith(["admin:access"]));
afterEach(signOut);

const updateSettings = vi.fn().mockResolvedValue({});
const getSettings = vi.fn();

const renderForm = (ui: ReactElement) => render(ui, { wrapper: QueryWrapper });

// The real mutation hook runs: what the reader sees on a refusal is decided
// by how the form calls it, so the test must not replace it.
vi.mock("@/lib/api/modules", () => ({
  modulesApi: {
    updateSettings: (...args: unknown[]) => updateSettings(...args),
    getSettings: (...args: unknown[]) => getSettings(...args),
  },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const enabledModules = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock("@/contexts/ModulesContext", () => ({
  useEnabledModulesOptional: () => enabledModules.list,
}));

// A nested schema, like the recipes module's — the shape the flat form state
// has to survive a round trip through.
const schema: ModuleSettingsSchema = {
  type: "object",
  properties: {
    jina: {
      type: "object",
      properties: {
        api_key: { type: "string", format: "secret", title: "Jina API key" },
      },
    },
    enable_cost_calculation: {
      type: "boolean",
      default: true,
      title: "Enable cost calculation",
    },
  },
};

describe("ModuleSettingsForm field descriptions", () => {
  it("shows a choice field's description beside its select", () => {
    const withDescriptions: ModuleSettingsSchema = {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["fast", "exact"],
          title: "Mode",
          description: "How the module weighs speed against precision",
        },
        label_text: {
          type: "string",
          title: "Label text",
          description: "Printed under the barcode",
        },
      },
    };
    renderForm(
      <ModuleSettingsForm
        moduleName="recipes"
        schema={withDescriptions}
        initialValues={{}}
      />,
    );

    expect(
      screen.getByText("How the module weighs speed against precision"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("field-mode")).toHaveAccessibleDescription(
      "How the module weighs speed against precision",
    );
    expect(screen.getByTestId("field-label_text")).toHaveAccessibleDescription(
      "Printed under the barcode",
    );
  });
});

describe("ModuleSettingsForm with a nested schema", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sends the payload in the schema's shape, not with dotted keys", async () => {
    renderForm(
      <ModuleSettingsForm
        moduleName="recipes"
        schema={schema}
        initialValues={{}}
      />,
    );
    fireEvent.change(screen.getByTestId("field-jina.api_key"), {
      target: { value: "jina_abc" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(updateSettings).toHaveBeenCalled());
    const payload = updateSettings.mock.calls[0][1];
    // `{"jina.api_key": …}` is rejected by the backend: the schema declares
    // `jina` as an object with `additionalProperties: false`.
    expect(Object.keys(payload)).not.toContain("jina.api_key");
    expect(payload).toEqual({
      jina: { api_key: "jina_abc" },
      enable_cost_calculation: true,
    });
  });

  it("shows a stored nested secret as already set", () => {
    renderForm(
      <ModuleSettingsForm
        moduleName="recipes"
        schema={schema}
        initialValues={{ jina: { api_key: "**********" } }}
      />,
    );
    // The masked marker has to reach the field, or the screen says no key is
    // stored and the user retypes one they already have. The value itself
    // cannot be shown — it never leaves the server unmasked — so the field
    // says a key exists instead.
    const input = screen.getByTestId("field-jina.api_key");
    expect(input).toHaveValue("");
    expect(input.getAttribute("placeholder")).toMatch(/stored/i);
  });

  it("leaves an untouched secret out of the payload instead of blanking it", async () => {
    renderForm(
      <ModuleSettingsForm
        moduleName="recipes"
        schema={schema}
        initialValues={{ jina: { api_key: "**********" } }}
      />,
    );
    // Something else is changed so there is a Save to press; the secret stays
    // as it was.
    fireEvent.click(screen.getByTestId("field-enable_cost_calculation"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(updateSettings).toHaveBeenCalled());
    expect(updateSettings.mock.calls[0][1]).toEqual({
      enable_cost_calculation: false,
    });
  });
});

describe("ModuleSettingsForm — an array setting", () => {
  const listSchema: ModuleSettingsSchema = {
    type: "object",
    properties: {
      allowed_hosts: {
        type: "array",
        items: { type: "string" },
        title: "Allowed hosts",
        description: "Host headers the endpoint accepts.",
        default: [],
      },
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useFormGuardStore.getState().setDirtyForm(null);
  });

  it("shows a stored list one per line and saves the lines as a list", async () => {
    renderForm(
      <ModuleSettingsForm
        moduleName="mcp_server"
        schema={listSchema}
        initialValues={{ allowed_hosts: ["old.example.org"] }}
      />,
    );

    const field = screen.getByTestId("field-allowed_hosts");
    expect(field).toHaveValue("old.example.org");
    fireEvent.change(field, {
      target: { value: "inventari.example.org\n\n mcp.example.org \n" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(updateSettings).toHaveBeenCalled());
    // A string here is what the API refuses with SETTINGS_VALUE_NOT_ARRAY.
    expect(updateSettings.mock.calls[0][1]).toEqual({
      allowed_hosts: ["inventari.example.org", "mcp.example.org"],
    });
  });

  it("shows the stored form after a save the server reduced to what was saved", async () => {
    renderForm(
      <ModuleSettingsForm
        moduleName="mcp_server"
        schema={listSchema}
        initialValues={{ allowed_hosts: ["magazyn.example.org"] }}
      />,
    );

    // The address a person copies from the browser; the server keeps the bare
    // host, so the refetched settings are the ones already here.
    fireEvent.change(screen.getByTestId("field-allowed_hosts"), {
      target: { value: "https://Magazyn.Example.org" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(updateSettings).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByTestId("field-allowed_hosts")).toHaveValue(
        "magazyn.example.org",
      ),
    );
    // Nothing is waiting to be saved once the server has answered.
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
  });

  // The settings a save replaced are not what the screen should show while
  // the refetched settings travel: the field keeps the value that was saved
  // until the stored form arrives in its place.
  it("does not bring the replaced settings back while the refetch travels", async () => {
    let resolveRefetch!: (value: unknown) => void;
    const refetch = new Promise((resolve) => {
      resolveRefetch = resolve;
    });
    getSettings
      .mockResolvedValueOnce({
        settings: { allowed_hosts: ["stare.example.org"] },
        settings_schema: listSchema,
      })
      .mockReturnValueOnce(refetch);

    function MCPHostsSettings() {
      const { data } = useModuleSettings("mcp_server");
      if (!data?.settings_schema) return null;
      return (
        <ModuleSettingsForm
          moduleName="mcp_server"
          schema={data.settings_schema}
          initialValues={data.settings}
        />
      );
    }

    renderForm(<MCPHostsSettings />);
    const field = await screen.findByTestId("field-allowed_hosts");
    expect(field).toHaveValue("stare.example.org");

    fireEvent.change(field, { target: { value: "https://nowy.example.org" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(getSettings).toHaveBeenCalledTimes(2));
    // Let the save continuation and the effects it schedules run.
    await act(async () => {});
    expect(field).not.toHaveValue("stare.example.org");

    resolveRefetch({
      settings: { allowed_hosts: ["nowy.example.org"] },
      settings_schema: listSchema,
    });
    await waitFor(() => expect(field).toHaveValue("nowy.example.org"));
  });
});

describe("ModuleSettingsForm — a refused save", () => {
  it("shows the server's own sentence instead of failing silently", async () => {
    const sentence =
      "Ustawienie „warranty_warning_days” może wynosić najwyżej 365, podano 999";
    updateSettings.mockRejectedValueOnce(
      new AxiosError(
        "Request failed",
        "ERR_BAD_REQUEST",
        undefined,
        undefined,
        {
          status: 400,
          statusText: "Bad Request",
          headers: {},
          config: {} as never,
          data: { detail: sentence },
        },
      ),
    );
    renderForm(
      <ModuleSettingsForm
        moduleName="equipment"
        schema={schema}
        initialValues={{}}
      />,
    );
    fireEvent.click(screen.getByTestId("field-enable_cost_calculation"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(sentence));
  });
});

/**
 * At 390px this checkbox measured 13x20 on the three module-settings
 * routes that carry one: the bare square, squeezed by the flex row it sits in,
 * with no label around it to tap. jsdom has no layout, so these pin the
 * structure — the square keeps its size, the label around it
 * carries the target — and the live measurement is done in a browser.
 */
describe("ModuleSettingsForm — the boolean field is a 44px target", () => {
  it("wraps the checkbox in a label the thumb can land on", () => {
    renderForm(
      <ModuleSettingsForm
        moduleName="recipes"
        schema={schema}
        initialValues={{}}
      />,
    );

    const box = screen.getByRole("checkbox", {
      name: "Enable cost calculation",
    });
    expect(box.className).toContain("h-5");
    expect(box.className).toContain("w-5");

    const label = box.closest("label");
    expect(label).not.toBeNull();
    expect(label?.className).toContain("h-touch");
    expect(label?.className).toContain("w-touch");
    // Without this the row squeezes the box: `min-w-0` beside it, no shrink
    // guard of its own, and 20px of content in a 13px slot.
    expect(label?.className).toContain("shrink-0");
  });
});

describe("ModuleSettingsForm on its own", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useFormGuardStore.getState().setDirtyForm(null);
  });

  it("shows no Save until a field changes, then a sticky one, and confirms once", async () => {
    renderForm(
      <ModuleSettingsForm
        moduleName="recipes"
        schema={schema}
        initialValues={{}}
      />,
    );
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();

    fireEvent.click(screen.getByTestId("field-enable_cost_calculation"));
    const bar = await screen.findByRole("region", {
      name: /save the changes/i,
    });
    expect(bar.className).toContain("sticky");

    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith("Settings saved");
  });

  it("asks before the page is left with an unsaved edit, and stops asking once it is reverted", async () => {
    renderForm(
      <ModuleSettingsForm
        moduleName="recipes"
        schema={schema}
        initialValues={{}}
      />,
    );
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();

    fireEvent.click(screen.getByTestId("field-enable_cost_calculation"));
    await waitFor(() =>
      expect(useFormGuardStore.getState().dirtyForm).toBe(
        "The module settings",
      ),
    );

    fireEvent.click(screen.getByTestId("field-enable_cost_calculation"));
    await waitFor(() =>
      expect(useFormGuardStore.getState().dirtyForm).toBeNull(),
    );
  });
});

describe("ModuleSettingsForm under a page with one Save", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function PageSave() {
    const { dirty, saveAll } = usePageSave();
    return (
      <button type="button" disabled={!dirty} onClick={() => void saveAll()}>
        page save
      </button>
    );
  }

  it("hands its edit to the page instead of showing a Save of its own", async () => {
    renderForm(
      <PageSaveProvider>
        <ModuleSettingsForm
          moduleName="recipes"
          schema={schema}
          initialValues={{}}
        />
        <PageSave />
      </PageSaveProvider>,
    );

    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByRole("button", { name: "page save" })).toBeDisabled();

    fireEvent.click(screen.getByTestId("field-enable_cost_calculation"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "page save" })).toBeEnabled(),
    );
    expect(updateSettings).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "page save" }));

    await waitFor(() => expect(updateSettings).toHaveBeenCalled());
    expect(updateSettings.mock.calls[0][1]).toMatchObject({
      enable_cost_calculation: false,
    });
    // The page says "saved" once for everything it wrote.
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("ModuleSettingsForm — a number outside its bounds", () => {
  const windowSchema: ModuleSettingsSchema = {
    type: "object",
    properties: {
      warning_window_days: {
        type: "integer",
        minimum: 1,
        maximum: 365,
        default: 30,
        title: "Warning window",
      },
    },
  };

  it("answers in the app's own words and does not save, instead of the browser's bubble", async () => {
    vi.clearAllMocks();
    const { container } = renderForm(
      <ModuleSettingsForm
        moduleName="equipment"
        schema={windowSchema}
        initialValues={{}}
      />,
    );
    fireEvent.change(screen.getByTestId("field-warning_window_days"), {
      target: { value: "-3" },
    });

    // The message is the app's, in the app's language, and rides on the field.
    expect(
      screen.getByText("Enter a number from 1 to 365."),
    ).toBeInTheDocument();
    // The browser's own validation is off, so its bubble cannot answer first.
    expect(container.querySelector("form")).toHaveAttribute("novalidate");

    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(updateSettings).not.toHaveBeenCalled());
  });

  it("refuses a fraction on a whole-number setting in the app's own words", async () => {
    vi.clearAllMocks();
    renderForm(
      <ModuleSettingsForm
        moduleName="equipment"
        schema={windowSchema}
        initialValues={{}}
      />,
    );
    fireEvent.change(screen.getByTestId("field-warning_window_days"), {
      target: { value: "1.5" },
    });

    expect(screen.getByText("Enter a whole number.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(updateSettings).not.toHaveBeenCalled());
  });

  it("says so on the field and does not save when the number cannot be read", async () => {
    vi.clearAllMocks();
    renderForm(
      <ModuleSettingsForm
        moduleName="equipment"
        schema={windowSchema}
        initialValues={{}}
      />,
    );
    // `1e` is not a number: the browser reports the box as empty.
    fireEvent.change(screen.getByTestId("field-warning_window_days"), {
      target: { value: "" },
    });

    expect(screen.getByText("Enter a whole number.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(updateSettings).not.toHaveBeenCalled());
  });

  it("says so, for a decimal setting too, when the number cannot be read", async () => {
    vi.clearAllMocks();
    renderForm(
      <ModuleSettingsForm
        moduleName="equipment"
        schema={{
          type: "object",
          properties: {
            tolerance: { type: "number", default: 0.5, title: "Tolerance" },
          },
        }}
        initialValues={{}}
      />,
    );
    fireEvent.change(screen.getByTestId("field-tolerance"), {
      target: { value: "" },
    });

    expect(screen.getByText("Enter a number.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(updateSettings).not.toHaveBeenCalled());
  });

  it("saves once the number is back in range", async () => {
    vi.clearAllMocks();
    renderForm(
      <ModuleSettingsForm
        moduleName="equipment"
        schema={windowSchema}
        initialValues={{}}
      />,
    );
    fireEvent.change(screen.getByTestId("field-warning_window_days"), {
      target: { value: "14" },
    });
    expect(screen.queryByText(/Enter a number/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith("equipment", {
        warning_window_days: 14,
      }),
    );
  });
});

describe("ModuleSettingsForm — a nullable number", () => {
  const ceilingSchema: ModuleSettingsSchema = {
    type: "object",
    properties: {
      over_receipt_ceiling_percent: {
        type: "number",
        nullable: true,
        default: null,
        minimum: 0,
        maximum: 1000,
        title: "Over-receipt ceiling",
      },
    },
  };

  it("shows an unset ceiling as an empty box, not as 0", () => {
    renderForm(
      <ModuleSettingsForm
        moduleName="warehouse"
        schema={ceilingSchema}
        initialValues={{}}
      />,
    );

    expect(
      screen.getByTestId("field-over_receipt_ceiling_percent"),
    ).toHaveValue(null);
    expect(screen.queryByText(/Enter a number/)).not.toBeInTheDocument();
  });

  it("saves 0 as the number a person typed", async () => {
    vi.clearAllMocks();
    renderForm(
      <ModuleSettingsForm
        moduleName="warehouse"
        schema={ceilingSchema}
        initialValues={{}}
      />,
    );
    fireEvent.change(screen.getByTestId("field-over_receipt_ceiling_percent"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith("warehouse", {
        over_receipt_ceiling_percent: 0,
      }),
    );
  });

  it("saves a cleared box as null, the no-ceiling answer", async () => {
    vi.clearAllMocks();
    renderForm(
      <ModuleSettingsForm
        moduleName="warehouse"
        schema={ceilingSchema}
        initialValues={{ over_receipt_ceiling_percent: 50 }}
      />,
    );
    fireEvent.change(screen.getByTestId("field-over_receipt_ceiling_percent"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith("warehouse", {
        over_receipt_ceiling_percent: null,
      }),
    );
  });

  it("refuses text the browser cannot read instead of saving no ceiling", async () => {
    vi.clearAllMocks();
    renderForm(
      <ModuleSettingsForm
        moduleName="warehouse"
        schema={ceilingSchema}
        initialValues={{ over_receipt_ceiling_percent: 50 }}
      />,
    );
    const box = screen.getByTestId("field-over_receipt_ceiling_percent");
    // `5-` and `1e` leave a number box empty with `badInput` set — the same ""
    // a cleared box reports. jsdom does not parse numbers, so the flag that
    // tells the two apart is stubbed here.
    Object.defineProperty(box, "validity", {
      configurable: true,
      value: { badInput: true },
    });
    fireEvent.change(box, { target: { value: "" } });

    expect(screen.getByText("Enter a number.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(updateSettings).not.toHaveBeenCalled());
  });
});

describe("ModuleSettingsForm — a setting about another module", () => {
  const gated: ModuleSettingsSchema = {
    type: "object",
    properties: {
      enable_cost_calculation: {
        type: "boolean",
        default: true,
        title: "Enable cost calculation",
      },
      register_production_as_document: {
        type: "boolean",
        default: false,
        title: "Register production as internal issue documents",
        requires_modules: ["warehouse"],
      },
    },
  };
  const gatedTitle = "Register production as internal issue documents";

  afterEach(() => {
    enabledModules.list = [];
  });

  it("is not offered where the module it names is off", () => {
    enabledModules.list = ["recipes"];
    renderForm(
      <ModuleSettingsForm
        moduleName="recipes"
        schema={gated}
        initialValues={{}}
      />,
    );

    expect(screen.getByText("Enable cost calculation")).toBeInTheDocument();
    expect(screen.queryByText(gatedTitle)).toBeNull();
  });

  it("is offered once the module it names is on", () => {
    enabledModules.list = ["recipes", "warehouse"];
    renderForm(
      <ModuleSettingsForm
        moduleName="recipes"
        schema={gated}
        initialValues={{}}
      />,
    );

    expect(screen.getByText(gatedTitle)).toBeInTheDocument();
  });
});

describe("ModuleSettingsForm — the settings refetched under the form", () => {
  const twoFields: ModuleSettingsSchema = {
    type: "object",
    properties: {
      header: { type: "string", title: "Header" },
      footer: { type: "string", title: "Footer" },
      key: { type: "string", format: "secret", title: "Key" },
    },
  };
  const form = (values: Record<string, unknown>, moduleName = "labels") => (
    <ModuleSettingsForm
      moduleName={moduleName}
      schema={twoFields}
      initialValues={values}
    />
  );
  const type = (path: string, value: string) =>
    fireEvent.change(screen.getByTestId(`field-${path}`), {
      target: { value },
    });

  beforeEach(() => vi.clearAllMocks());

  it("keeps the typed text and secret; another module starts from its own", () => {
    const { rerender } = renderForm(form({ header: "A", footer: "B" }));
    type("header", "typed");
    type("key", "secret");

    rerender(form({ header: "A", footer: "C", key: "**********" }));
    expect(screen.getByTestId("field-header")).toHaveValue("typed");
    expect(screen.getByTestId("field-key")).toHaveValue("secret");
    expect(screen.getByTestId("field-footer")).toHaveValue("C");

    rerender(form({ header: "D" }, "recipes"));
    expect(screen.getByTestId("field-header")).toHaveValue("D");
  });

  it("keeps what is typed while a save is on its way", async () => {
    let answer!: (value: unknown) => void;
    updateSettings.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { rerender } = renderForm(form({ header: "A", footer: "B" }));
    type("header", "sent");
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(updateSettings).toHaveBeenCalled());

    type("footer", "later");
    rerender(form({ header: "sent", footer: "B" }));
    await act(async () => answer({}));

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(screen.getByTestId("field-header")).toHaveValue("sent");
    expect(screen.getByTestId("field-footer")).toHaveValue("later");
    expect(useFormGuardStore.getState().dirtyForm).toBe("The module settings");
  });

  it("keeps the saved value when the refetch after the save fails", async () => {
    getSettings
      .mockResolvedValueOnce({
        settings: { header: "old" },
        settings_schema: twoFields,
      })
      .mockRejectedValue(new Error("offline"));
    function Loaded() {
      const { data } = useModuleSettings("labels");
      return data?.settings_schema ? form(data.settings) : null;
    }
    renderForm(<Loaded />);
    await screen.findByTestId("field-header");
    type("header", "new");
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(screen.getByTestId("field-header")).toHaveValue("new");
    getSettings.mockReset();
  });
});
