import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ImportModal } from "./ImportModal";

describe("ImportModal — show example format", () => {
  it("invokes onShowExample when the link is clicked", () => {
    const onShowExample = vi.fn();
    render(
      <ImportModal
        isOpen
        importMode="json"
        importUrl=""
        importJson=""
        isPreviewPending={false}
        onModeChange={vi.fn()}
        onUrlChange={vi.fn()}
        onJsonChange={vi.fn()}
        onShowExample={onShowExample}
        onImport={vi.fn()}
        onClose={vi.fn()}
        titleText="Import recipe"
        urlTabText="URL"
        jsonTabText="JSON"
        urlLabel="Recipe URL"
        jsonLabel="Recipe JSON"
        urlPlaceholder="url"
        jsonPlaceholder="paste"
        showExampleText="Show example format"
        cancelText="Cancel"
        submitText="Import"
        parsingText="Parsing…"
      />,
    );
    fireEvent.click(screen.getByText("Show example format"));
    expect(onShowExample).toHaveBeenCalledTimes(1);
  });
});

describe("ImportModal — mode switch is a tablist", () => {
  it("exposes the two import modes as tabs, with the active one selected", () => {
    render(
      <ImportModal
        isOpen
        importMode="json"
        importUrl=""
        importJson=""
        isPreviewPending={false}
        onModeChange={vi.fn()}
        onUrlChange={vi.fn()}
        onJsonChange={vi.fn()}
        onShowExample={vi.fn()}
        onImport={vi.fn()}
        onClose={vi.fn()}
        titleText="Import recipe"
        urlTabText="URL"
        jsonTabText="JSON"
        urlLabel="Recipe URL"
        jsonLabel="Recipe JSON"
        urlPlaceholder="url"
        jsonPlaceholder="paste"
        showExampleText="Show example format"
        cancelText="Cancel"
        submitText="Import"
        parsingText="Parsing…"
      />,
    );
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.getByRole("tab", { name: "JSON" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "URL" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });
});

describe("ImportModal — padded content", () => {
  it("keeps the title off the sheet edge via a padded container", () => {
    render(
      <ImportModal
        isOpen
        importMode="url"
        importUrl=""
        importJson=""
        isPreviewPending={false}
        onModeChange={vi.fn()}
        onUrlChange={vi.fn()}
        onJsonChange={vi.fn()}
        onShowExample={vi.fn()}
        onImport={vi.fn()}
        onClose={vi.fn()}
        titleText="Import recipe"
        urlTabText="URL"
        jsonTabText="JSON"
        urlLabel="Recipe URL"
        jsonLabel="Recipe JSON"
        urlPlaceholder="url"
        jsonPlaceholder="paste"
        showExampleText="Show example format"
        cancelText="Cancel"
        submitText="Import"
        parsingText="Parsing…"
      />,
    );
    const title = screen.getByText("Import recipe");
    // Same padding container as the other Sheets in this module
    expect(title.parentElement).toHaveClass("p-5");
  });
});

describe("ImportModal — the import fields are named by labels, not placeholders", () => {
  // Both fields carried only a placeholder before, so a screen reader
  // announced an unnamed field and the placeholder stood in for a name.
  function renderModal(
    overrides: Partial<Parameters<typeof ImportModal>[0]> = {},
  ) {
    return render(
      <MemoryRouter>
        <ImportModal
          isOpen
          importMode="url"
          importUrl=""
          importJson=""
          isPreviewPending={false}
          onModeChange={vi.fn()}
          onUrlChange={vi.fn()}
          onJsonChange={vi.fn()}
          onShowExample={vi.fn()}
          onImport={vi.fn()}
          onClose={vi.fn()}
          titleText="Import recipe"
          urlTabText="URL"
          jsonTabText="JSON"
          urlLabel="Recipe URL"
          jsonLabel="Recipe JSON"
          urlPlaceholder="https://example.com/recipe"
          jsonPlaceholder="Paste recipe JSON here…"
          showExampleText="Show example format"
          cancelText="Cancel"
          submitText="Import"
          parsingText="Parsing…"
          {...overrides}
        />
      </MemoryRouter>,
    );
  }

  it("reaches the URL field by its label", () => {
    renderModal();
    const field = screen.getByLabelText("Recipe URL");
    expect(field).toHaveAttribute("placeholder", "https://example.com/recipe");
  });

  it("reaches the JSON field by its label", () => {
    renderModal({ importMode: "json" });
    const field = screen.getByLabelText("Recipe JSON");
    expect(field).toHaveAttribute("placeholder", "Paste recipe JSON here…");
  });
});

describe("ImportModal — URL tab refuses to offer what cannot work", () => {
  const aiBlockedProps = {
    urlNeedsAi: true,
    urlNeedsAiNotice: "Reading a recipe from a page needs an AI connection.",
    urlNeedsAiCtaText: "Set one up in Settings → AI Connections",
  };

  function renderModal(
    overrides: Partial<Parameters<typeof ImportModal>[0]> = {},
  ) {
    return render(
      <MemoryRouter>
        <ImportModal
          isOpen
          importMode="url"
          importUrl="https://example.com/recipe"
          importJson=""
          isPreviewPending={false}
          onModeChange={vi.fn()}
          onUrlChange={vi.fn()}
          onJsonChange={vi.fn()}
          onShowExample={vi.fn()}
          onImport={vi.fn()}
          onClose={vi.fn()}
          titleText="Import recipe"
          urlTabText="URL"
          jsonTabText="JSON"
          urlLabel="Recipe URL"
          jsonLabel="Recipe JSON"
          urlPlaceholder="url"
          jsonPlaceholder="paste"
          showExampleText="Show example format"
          cancelText="Cancel"
          submitText="Import"
          parsingText="Parsing…"
          {...overrides}
        />
      </MemoryRouter>,
    );
  }

  it("explains itself and holds the submit back while no connection is bound", () => {
    renderModal(aiBlockedProps);
    expect(
      screen.getByText(aiBlockedProps.urlNeedsAiNotice),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: aiBlockedProps.urlNeedsAiCtaText }),
    ).toHaveAttribute("href", "/settings/ai");
    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  });

  it("offers no URL field that could not be imported", () => {
    renderModal({ ...aiBlockedProps, importUrl: "" });
    expect(screen.queryByPlaceholderText("url")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Recipe URL")).not.toBeInTheDocument();
  });

  it("holds the submit back even over a leftover address", () => {
    renderModal(aiBlockedProps);
    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  });

  it("keeps a typed address in view under the notice", () => {
    renderModal(aiBlockedProps);
    expect(screen.getByLabelText("Recipe URL")).toHaveValue(
      "https://example.com/recipe",
    );
    expect(
      screen.getByText(aiBlockedProps.urlNeedsAiNotice),
    ).toBeInTheDocument();
  });

  it("leaves the JSON tab working — the paste path needs no connection", () => {
    renderModal({
      ...aiBlockedProps,
      importMode: "json",
      importJson: '{"name": "Soup"}',
    });
    expect(screen.getByRole("button", { name: "Import" })).toBeEnabled();
  });

  it("stays silent when the registry says the purpose is bound", () => {
    renderModal({
      urlNeedsAi: false,
      urlNeedsAiNotice: null,
      urlNeedsAiCtaText: aiBlockedProps.urlNeedsAiCtaText,
    });
    expect(screen.queryByText(/is not configured yet/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import" })).toBeEnabled();
  });
});

describe("ImportModal — one height for both modes", () => {
  it("keeps both panels mounted in one grid cell, so the sheet does not jump between modes", () => {
    render(
      <ImportModal
        isOpen
        importMode="url"
        importUrl=""
        importJson=""
        isPreviewPending={false}
        onModeChange={vi.fn()}
        onUrlChange={vi.fn()}
        onJsonChange={vi.fn()}
        onShowExample={vi.fn()}
        onImport={vi.fn()}
        onClose={vi.fn()}
        titleText="Import recipe"
        urlTabText="URL"
        jsonTabText="JSON"
        urlLabel="Recipe URL"
        jsonLabel="Recipe JSON"
        urlPlaceholder="url"
        jsonPlaceholder="paste"
        showExampleText="Show example format"
        cancelText="Cancel"
        submitText="Import"
        parsingText="Parsing…"
      />,
    );
    // The JSON mode is taller than the URL mode; both stay in the layout, so
    // the sheet keeps still on every switch.
    const panels = screen.getAllByRole("tabpanel", { hidden: true });
    expect(panels).toHaveLength(2);
    for (const panel of panels) {
      expect(panel.className).toContain("col-start-1");
      expect(panel.parentElement?.className).toContain("grid");
    }
  });
});
