import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { render, screen, waitFor } from "@/test/utils";
import { serveLocations } from "@/test/serveLocations";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import ProductFormContent from "./ProductFormContent";
import type { FieldDefinition } from "@/types";

vi.mock("../UnifiedFieldRenderer", () => ({
  default: () => <div data-testid="renderer" />,
}));

const nameField: FieldDefinition = {
  key: "name",
  label: "Product name",
  type: "text",
  visible: true,
  required: true,
  is_system: false,
};

beforeEach(() => {
  serveLocations([{ id: "loc-1", name: "Shelf A" }]);
});

function renderForm(
  formData: Record<string, unknown>,
  onAddStorage?: (query: string) => void,
) {
  return render(
    <ProductFormContent
      formData={formData}
      onChange={vi.fn()}
      errors={{}}
      fieldDefinitions={[nameField]}
      onAddStorage={onAddStorage}
    />,
  );
}

describe("ProductFormContent — the row above the sections", () => {
  /**
   * The control owns its label (UI_GUIDELINES §2.10). A label written beside it
   * is the thing that drifts, and two fields side by side would show two
   * label voices.
   */
  it("names the product through the control, not a label beside it", () => {
    renderForm({ name: "" });

    const input = screen.getByLabelText(/product name/i);
    expect(input).toHaveAttribute("id");
    // The required mark travels on the control, never baked into the string.
    expect(input).toBeRequired();
    expect(screen.queryByText("Product name *")).not.toBeInTheDocument();
  });

  it("opens the chosen location in the mode the link promises", () => {
    // The link keeps one name; with a place chosen it opens its edit sheet.
    renderForm({ name: "", location_id: "loc-1" });

    expect(
      screen.getByRole("link", { name: /manage locations/i }),
    ).toHaveAttribute("href", "/inventory/locations/loc-1?configure=true");
  });

  it("falls back to the list, and says so, when nothing is chosen", () => {
    renderForm({ name: "" });

    const link = screen.getByRole("link", { name: /manage locations/i });
    expect(link).toHaveAttribute("href", "/inventory/locations");
  });

  // A place missing from the list is made from the picker, without leaving the form.
  it("offers a new location from the picker itself", async () => {
    const onAddStorage = vi.fn();
    renderForm({ name: "" }, onAddStorage);

    await userEvent.click(
      screen.getByRole("button", { name: /add new location/i }),
    );

    expect(onAddStorage).toHaveBeenCalledWith("");
  });

  it("carries a search that found nothing into the new location", async () => {
    const onAddStorage = vi.fn();
    renderForm({ name: "" }, onAddStorage);
    const underPicker = screen.getByRole("button", {
      name: /add new location/i,
    });

    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.type(
      screen.getByRole("combobox", { name: /search/i }),
      "Cold room",
    );
    // The panel's door, not the button under the picker — it opens once the
    // server has answered that nothing is called that.
    const doorOf = () =>
      screen
        .getAllByRole("button", { name: /add new location/i })
        .find((button) => button !== underPicker);
    await waitFor(() => expect(doorOf()).toBeDefined());
    await userEvent.click(doorOf() as HTMLElement);

    expect(onAddStorage).toHaveBeenCalledWith("Cold room");
  });

  // The product form sits inside a <form>; a button there without a type
  // is a submit, and this one saved a valid product instead of opening the
  // new location.
  it("asks for a new location without submitting the product", async () => {
    const onAddStorage = vi.fn();
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <ProductFormContent
          formData={{ name: "Bolts", location_id: "loc-1" }}
          onChange={vi.fn()}
          errors={{}}
          fieldDefinitions={[nameField]}
          onAddStorage={onAddStorage}
        />
      </form>,
    );

    await userEvent.click(
      screen.getByRole("button", { name: /add new location/i }),
    );

    expect(onAddStorage).toHaveBeenCalledWith("");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  // Two buttons under one field for one act read as two different things.
  it("leaves creating to the note that stands where there is no location", () => {
    render(
      <ProductFormContent
        formData={{ name: "" }}
        onChange={vi.fn()}
        errors={{}}
        fieldDefinitions={[nameField]}
        storageGate={<button type="button">Create location</button>}
        onAddStorage={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Create location" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /add new location/i }),
    ).not.toBeInTheDocument();
  });

  it("offers no new location where the caller cannot make one", () => {
    renderForm({ name: "" });

    expect(
      screen.queryByRole("option", { name: /add new location/i }),
    ).not.toBeInTheDocument();
  });
});

describe("ProductFormContent — a place made from the storage picker", () => {
  beforeEach(() => {
    signInWith(["items:write", "locations:write"]);
  });

  afterEach(() => {
    signOut();
  });

  it("offers the new-location door without a caller-provided handler", async () => {
    serveLocations([{ id: "loc-1", name: "Shelf A" }]);
    renderForm({ name: "" });

    await userEvent.click(screen.getByRole("combobox"));
    await screen.findByText("Shelf A");

    expect(
      screen.getByRole("option", { name: /add new location/i }),
    ).toBeInTheDocument();
  });

  it("creates the place from the picker and selects it on the form", async () => {
    serveLocations([{ id: "loc-1", name: "Shelf A" }]);
    const onChange = vi.fn();
    let posted: unknown;
    server.use(
      http.post("/api/v1/locations", async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json(
          { id: "loc-new", name: "Shelf B", parent_id: null },
          { status: 201 },
        );
      }),
    );
    render(
      <ProductFormContent
        formData={{ name: "" }}
        onChange={onChange}
        errors={{}}
        fieldDefinitions={[nameField]}
      />,
    );

    await userEvent.click(screen.getByRole("combobox"));
    await screen.findByText("Shelf A");
    await userEvent.click(
      screen.getByRole("option", { name: /add new location/i }),
    );
    await userEvent.type(await screen.findByLabelText(/^name$/i), "Shelf B");
    await userEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith("location_id", "loc-new"),
    );
    expect(posted).toEqual({ name: "Shelf B", parent_id: null });
  });

  it("offers no door to a reader who may only read places", async () => {
    signInWith(["items:write", "locations:read"]);
    serveLocations([{ id: "loc-1", name: "Shelf A" }]);
    renderForm({ name: "" });

    await userEvent.click(screen.getByRole("combobox"));
    await screen.findByText("Shelf A");

    expect(
      screen.queryByRole("option", { name: /add new location/i }),
    ).not.toBeInTheDocument();
  });
});

describe("ProductFormContent — the order of the sections", () => {
  it("asks how many before it asks what exactly", () => {
    render(
      <ProductFormContent
        formData={{ name: "" }}
        onChange={vi.fn()}
        errors={{}}
        fieldDefinitions={[
          { ...nameField, key: "brand", required: false },
          { ...nameField, key: "quantity", type: "number" },
        ]}
      />,
    );

    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["Location & stock", "Product Identification"]);
  });
});

describe("ProductFormContent — read-only", () => {
  function renderReadOnly() {
    return render(
      <ProductFormContent
        formData={{ name: "Tape", location_id: "loc-1" }}
        onChange={vi.fn()}
        errors={{}}
        fieldDefinitions={[nameField]}
        imagePreview={null}
        setImagePreview={vi.fn()}
        readOnly
      />,
    );
  }

  it("draws the photo tile without a way to pick a file", () => {
    const { container } = renderReadOnly();

    expect(container.querySelector('input[type="file"]')).toBeNull();
  });

  it("leaves out the link into the location's settings", () => {
    renderReadOnly();

    expect(
      screen.queryByRole("link", { name: /manage locations/i }),
    ).not.toBeInTheDocument();
  });

  it("keeps both for a form that may write", () => {
    const { container } = render(
      <ProductFormContent
        formData={{ name: "Tape", location_id: "loc-1" }}
        onChange={vi.fn()}
        errors={{}}
        fieldDefinitions={[nameField]}
        imagePreview={null}
        setImagePreview={vi.fn()}
      />,
    );

    expect(container.querySelector('input[type="file"]')).not.toBeNull();
    expect(
      screen.getByRole("link", { name: /manage locations/i }),
    ).toBeInTheDocument();
  });
});
