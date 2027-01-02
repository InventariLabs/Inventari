import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  TemplateEditorModal,
  hasBalancedHtml,
} from "@/modules/shared/components/TemplateEditorModal";
import { server } from "@/test/mocks/server";
import { errorAlways } from "@/test/mocks/errors";
import { withLanguage } from "@/test/mocks/i18n";
import { http, HttpResponse } from "msw";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const mockPlaceholders = [
  { key: "{{document_number}}", description: "Document number" },
  { key: "{{partner_name}}", description: "Partner name" },
];

const documentTypes = [
  { value: "STANDARD", label: "Standard" },
  { value: "PL_PZ", label: "PL PZ" },
];

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>{children}</BrowserRouter>
    </QueryClientProvider>
  );
};

describe("hasBalancedHtml", () => {
  it("accepts balanced markup", () => {
    expect(hasBalancedHtml("<p>Hello</p>")).toBe(true);
    expect(hasBalancedHtml("<div><span>x</span></div>")).toBe(true);
    expect(hasBalancedHtml("<table><tr><td>1</td></tr></table>")).toBe(true);
    expect(hasBalancedHtml("<img src='x' /><br>")).toBe(true);
  });

  it("rejects unbalanced or unclosed markup", () => {
    expect(hasBalancedHtml("<div><span>x</div>")).toBe(false);
    expect(hasBalancedHtml("<p>Hello")).toBe(false);
    expect(hasBalancedHtml("</p>")).toBe(false);
  });
});

describe("TemplateEditorModal", () => {
  const onClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    server.use(
      http.get("/api/v1/warehouse/templates/placeholders", () =>
        HttpResponse.json(mockPlaceholders),
      ),
    );
  });

  it("renders create mode", async () => {
    render(
      <TemplateEditorModal
        module="warehouse"
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(
        screen.getAllByText("Create template").length,
      ).toBeGreaterThanOrEqual(1);
    });
  });

  it("renders edit mode when template provided", async () => {
    const template = {
      id: "tpl-1",
      module: "warehouse",
      name: "My Template",
      document_type: "STANDARD",
      body_html: "<p>Hello</p>",
      version: 1,
      is_default: false,
      created_by: null,
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-01T00:00:00Z",
      source_outdated: false,
      source_modified: false,
    };

    render(
      <TemplateEditorModal
        module="warehouse"
        template={template}
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(screen.getByText("Edit template")).toBeInTheDocument();
    });
  });

  it("says the placeholders did not load, with a retry, instead of an empty panel", async () => {
    errorAlways("/api/v1/warehouse/templates/placeholders", 500);
    render(
      <TemplateEditorModal
        module="warehouse"
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/error/i);
    expect(
      within(alert).getByRole("button", { name: /try again/i }),
    ).toBeVisible();
    expect(screen.queryByText("Document number")).not.toBeInTheDocument();
  });

  it("shows placeholders list", async () => {
    render(
      <TemplateEditorModal
        module="warehouse"
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(screen.getByText("Document number")).toBeInTheDocument();
      expect(screen.getByText("Partner name")).toBeInTheDocument();
    });
  });

  it("sets the key, the description and the example in tokens that read on the raised surface", async () => {
    // The list sits on the raised surface. The muted token measured 4.07:1
    // there in dark and the example's /70 opacity 2.8:1; the brand-text token
    // carries the key and the secondary one the lines under it.
    server.use(
      http.get("*/api/v1/purchase-orders/templates/placeholders", () =>
        HttpResponse.json([
          {
            key: "{{document_number}}",
            description: "Document number",
            example: "PO/2026/001",
          },
        ]),
      ),
    );
    render(
      <TemplateEditorModal
        module="purchase-orders"
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );

    const key = await screen.findByText("{{document_number}}");
    expect(key).toHaveClass("text-on-primary");
    expect(key.className).not.toContain("/70");
    expect(screen.getByText("Document number")).toHaveClass(
      "text-on-secondary",
    );
    const example = screen.getByText(/PO\/2026\/001/);
    expect(example).toHaveClass("text-on-secondary");
    expect(example).not.toHaveClass("text-on-muted");
  });

  it("calls onClose when close button clicked", async () => {
    const user = userEvent.setup();
    render(
      <TemplateEditorModal
        module="warehouse"
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(
        screen.getAllByText("Create template").length,
      ).toBeGreaterThanOrEqual(1);
    });

    const closeBtn = screen.getByRole("button", { name: "Close" });
    await user.click(closeBtn);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps the typed template when the save is rejected with 409", async () => {
    const user = userEvent.setup();
    errorAlways("/api/v1/warehouse/templates", 409, {
      method: "post",
      code: "TEMPLATE_NAME_TAKEN",
      message: "A template with this name already exists",
    });

    render(
      <TemplateEditorModal
        module="warehouse"
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(
        screen.getAllByText("Create template").length,
      ).toBeGreaterThanOrEqual(1);
    });

    const nameField = screen.getByPlaceholderText(
      "e.g. Company Handover Protocol",
    );
    await user.type(nameField, "Handover");
    await user.type(screen.getByPlaceholderText("<html>..."), "<p>Hi</p>");

    await user.click(screen.getByRole("button", { name: "Create template" }));

    // The work survives the rejection and the modal stays open. No message is
    // shown — useCreateTemplate passes no errorFallback to useAppMutation, so
    // a rejected save is silent. Asserting the silence would bless it; this
    // asserts only what is true and correct today.
    await waitFor(() => {
      expect(nameField).toHaveValue("Handover");
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says under the body what is wrong with a layout that does not parse", async () => {
    const user = userEvent.setup();
    const reason = "The template was not saved: line 1: the syntax is wrong";
    errorAlways("/api/v1/warehouse/templates", 400, {
      method: "post",
      code: "TEMPLATE_NOT_SAVED_SYNTAX",
      message: reason,
    });
    server.use(
      http.post("*/templates/preview", () =>
        HttpResponse.json({ html: "<p>Hi</p>" }),
      ),
    );

    render(
      <TemplateEditorModal
        module="warehouse"
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
        previewSupported
      />,
      { wrapper: createWrapper() },
    );

    await user.type(
      screen.getByPlaceholderText("e.g. Company Handover Protocol"),
      "Handover",
    );
    await user.type(screen.getByPlaceholderText("<html>..."), "<p>Hi</p>");
    await user.click(screen.getByRole("button", { name: "Show preview" }));
    await user.click(screen.getByRole("button", { name: "Create template" }));

    const body = await screen.findByRole("textbox", { name: "HTML Body" });
    await waitFor(() => expect(body).toHaveAccessibleDescription(reason));
    expect(body).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("offers the preview toggle only where the module can serve it", async () => {
    // Equipment has no preview endpoint, so the toggle is not offered there:
    // the frame would ask an address the backend does not expose, so the panel
    // answered with the render-failure sentence for a completely different
    // reason. Without support the editor offers no control at all.
    server.use(
      http.get("/api/v1/equipment/templates/placeholders", () =>
        HttpResponse.json(mockPlaceholders),
      ),
    );

    render(
      <TemplateEditorModal
        module="equipment"
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(screen.getByText("Document number")).toBeInTheDocument();
    });
    expect(screen.queryByText("Show preview")).not.toBeInTheDocument();
  });

  it("sets the preview toggle in the brand text token, not the raw ramp", async () => {
    // text-primary-500 measured 3.68:1 on white and 4.05:1 on the dark card.
    render(
      <TemplateEditorModal
        module="warehouse"
        previewSupported
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );
    const toggle = await screen.findByRole("button", { name: /show preview/i });
    expect(toggle).toHaveClass("text-on-primary");
    expect(toggle.className).not.toMatch(/text-primary-\d/);
  });

  it("resolves the tooltip through the same catalogue as the line under it", async () => {
    // Two readings of one placeholder were resolved separately, so the
    // catalogue reached only the second: hovering a symbol answered in the
    // API's English while the text under it spoke the reader's language.
    server.use(
      http.get("*/api/v1/purchase-orders/templates/placeholders", () =>
        HttpResponse.json(mockPlaceholders),
      ),
    );

    await withLanguage("pl", async () => {
      render(
        <TemplateEditorModal
          module="purchase-orders"
          documentTypes={documentTypes}
          i18nNamespace="purchase_orders"
          placeholderDescriptions={[
            {
              key: "{{document_number}}",
              descriptionKey: "templates.placeholders.po_number",
            },
          ]}
          onClose={onClose}
        />,
        { wrapper: createWrapper() },
      );

      const button = (await screen.findByText("{{document_number}}")).closest(
        "button",
      );

      expect(button).toHaveAttribute(
        "title",
        "Numer zamówienia zakupu (nadawany automatycznie)",
      );
      expect(button).toHaveTextContent(
        "Numer zamówienia zakupu (nadawany automatycznie)",
      );
    });
  });

  it("heads the insertable fields in Polish words", async () => {
    await withLanguage("pl", async () => {
      render(
        <TemplateEditorModal
          module="warehouse"
          documentTypes={documentTypes}
          placeholderDescriptions={[]}
          onClose={onClose}
        />,
        { wrapper: createWrapper() },
      );

      expect(await screen.findByText("Pola do wstawienia")).toBeInTheDocument();
    });
  });

  it("speaks the reader's language where a screen passes no hint or message of its own", async () => {
    // The documents and equipment screens pass neither prop; the dialog
    // answered a Polish reader with its English literals.
    await withLanguage("pl", async () => {
      const user = userEvent.setup();
      render(
        <TemplateEditorModal
          module="warehouse"
          documentTypes={documentTypes}
          placeholderDescriptions={[]}
          onClose={onClose}
        />,
        { wrapper: createWrapper() },
      );

      const name = await screen.findByPlaceholderText(/^np\. /);
      expect(name).toBeInTheDocument();

      await user.type(name, "Protokół");
      const body = screen.getByRole("textbox", { name: /HTML/i });
      await user.click(body);
      await user.paste("<div><p>niedomknięte</div>");
      await user.click(screen.getByRole("button", { name: /utwórz|zapisz/i }));

      expect(await screen.findByText(/niezbalansowany/)).toBeInTheDocument();
    });
  });

  it("phrases a category custom field in the reader's language", async () => {
    // The API describes it as '<label> — custom field of <categories>', one
    // English sentence the frontend cannot translate; label and categories
    // arrive as fields of their own.
    server.use(
      http.get("*/api/v1/equipment/templates/placeholders", () =>
        HttpResponse.json([
          {
            key: "{{custom.operating_hours}}",
            description: "Operating hours — custom field of Machines, Vehicles",
            custom_field_label: "Operating hours",
            custom_field_categories: ["Machines", "Vehicles"],
          },
        ]),
      ),
    );

    await withLanguage("pl", async () => {
      render(
        <TemplateEditorModal
          module="equipment"
          documentTypes={documentTypes}
          i18nNamespace="equipment"
          placeholderDescriptions={[]}
          onClose={onClose}
        />,
        { wrapper: createWrapper() },
      );

      const button = (
        await screen.findByText("{{custom.operating_hours}}")
      ).closest("button");

      expect(button).toHaveTextContent(
        "Operating hours — pole własne kategorii: Machines, Vehicles",
      );
      expect(button).not.toHaveTextContent("custom field of");
    });
  });

  it("wraps a placeholder description inside the panel's narrow column", async () => {
    // The panel is a quarter of the sheet on a wide screen. A description
    // with one long unbroken token ("(GOOD/DAMAGED/NEEDS_REPAIR)") widened the
    // scrolling panel instead of wrapping, so its tail was cut off. The
    // description wraps anywhere it must; the key already breaks.
    server.use(
      http.get("*/api/v1/equipment/templates/placeholders", () =>
        HttpResponse.json([
          {
            key: "{{checkin_condition}}",
            description: "Stan przy zwrocie (GOOD/DAMAGED/NEEDS_REPAIR)",
          },
        ]),
      ),
    );
    render(
      <TemplateEditorModal
        module="equipment"
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );

    const description = await screen.findByText(
      "Stan przy zwrocie (GOOD/DAMAGED/NEEDS_REPAIR)",
    );
    expect(description).toHaveClass("break-words");
    expect(description.closest("button")).toHaveClass("min-w-0");
  });

  it("documents can preview its draft render", async () => {
    render(
      <TemplateEditorModal
        module="warehouse"
        previewSupported
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(screen.getByText("Show preview")).toBeInTheDocument();
    });
  });
});

describe("TemplateEditorModal — leaving with unsaved edits", () => {
  const saved = {
    id: "tpl-1",
    module: "warehouse",
    name: "My Template",
    document_type: "STANDARD",
    body_html: "<p>Hello</p>",
    version: 1,
    is_default: false,
    created_by: null,
    created_at: "2024-01-01T00:00:00Z",
    updated_at: "2024-01-01T00:00:00Z",
    source_outdated: false,
    source_modified: false,
  };

  function open(withTemplate: boolean) {
    const onClose = vi.fn();
    server.use(
      http.get("/api/v1/warehouse/templates/placeholders", () =>
        HttpResponse.json(mockPlaceholders),
      ),
    );
    render(
      <TemplateEditorModal
        module="warehouse"
        template={withTemplate ? saved : undefined}
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={onClose}
      />,
      { wrapper: createWrapper() },
    );
    return { onClose, user: userEvent.setup() };
  }

  it("closes at once on a template that was not changed", async () => {
    const { onClose, user } = open(true);
    await screen.findByDisplayValue("My Template");

    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks before Escape throws away an edited body, and closes on Discard", async () => {
    const { onClose, user } = open(true);
    await user.type(await screen.findByDisplayValue("<p>Hello</p>"), "x");

    await user.keyboard("{Escape}");

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("asks before Cancel throws away a typed name on a new template", async () => {
    const { onClose, user } = open(false);
    await user.type(await screen.findByLabelText(/name/i), "Delivery note");

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("TemplateEditorModal — a stored type the module does not offer", () => {
  const stored = {
    id: "tpl-1",
    module: "warehouse",
    name: "Hand-over form",
    document_type: "DEFAULT",
    body_html: "<p>Hello</p>",
    version: 1,
    is_default: false,
    created_by: null,
    created_at: "2024-01-01T00:00:00Z",
    updated_at: "2024-01-01T00:00:00Z",
    source_outdated: false,
    source_modified: false,
  };

  function open() {
    const sent: Record<string, unknown>[] = [];
    server.use(
      http.get("/api/v1/warehouse/templates/placeholders", () =>
        HttpResponse.json(mockPlaceholders),
      ),
      http.put("/api/v1/warehouse/templates/tpl-1", async ({ request }) => {
        sent.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(stored);
      }),
    );
    render(
      <TemplateEditorModal
        module="warehouse"
        template={stored}
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={vi.fn()}
      />,
      { wrapper: createWrapper() },
    );
    return { sent, user: userEvent.setup() };
  }

  it("shows it in words and keeps it on offer after another is picked", async () => {
    const { user } = open();
    const type = screen.getByRole("combobox", { name: /type/i });

    expect(type).toHaveDisplayValue("Unknown document type");

    await user.selectOptions(type, "Standard");
    expect(
      within(type).getByRole("option", { name: "Unknown document type" }),
    ).toBeInTheDocument();
  });

  it("leaves the type out of a save that did not change it", async () => {
    const { sent, user } = open();
    await user.type(screen.getByDisplayValue("Hand-over form"), " 2");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ name: "Hand-over form 2" });
    expect(sent[0]).not.toHaveProperty("document_type");
  });

  it("sends the type once a real one is picked", async () => {
    const { sent, user } = open();
    await user.selectOptions(
      screen.getByRole("combobox", { name: /type/i }),
      "Standard",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ document_type: "STANDARD" });
  });
});

describe("TemplateEditorModal's required fields", () => {
  it("marks them and says which are still empty", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/v1/warehouse/templates/placeholders", () =>
        HttpResponse.json(mockPlaceholders),
      ),
    );
    render(
      <TemplateEditorModal
        module="warehouse"
        documentTypes={documentTypes}
        placeholderDescriptions={[]}
        onClose={vi.fn()}
      />,
      { wrapper: createWrapper() },
    );

    const name = screen.getByRole("textbox", { name: /^Name/ });
    const body = screen.getByRole("textbox", { name: /HTML/i });
    expect(name).toHaveAttribute("aria-required", "true");
    expect(body).toHaveAttribute("aria-required", "true");

    const create = screen.getByRole("button", { name: "Create template" });
    expect(create).toBeDisabled();
    expect(create).toHaveAccessibleDescription(/^Fill in: .+, .+\.$/);

    await user.type(name, "Delivery note");
    await user.type(body, "<p>x</p>");

    expect(create).toBeEnabled();
    expect(screen.queryByText(/^Fill in:/)).not.toBeInTheDocument();
  });
});
