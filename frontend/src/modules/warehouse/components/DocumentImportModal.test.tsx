import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { toast } from "sonner";
import i18n from "@/i18n/config";
import { queryKeys } from "@/hooks/queries/keys";
import { useAuthStore } from "@/store/authStore";
import type { User } from "@/types";
import { DocumentImportModal, guessMapping } from "./DocumentImportModal";
import de from "@/modules/warehouse/i18n/de.json";
import en from "@/modules/warehouse/i18n/en.json";
import es from "@/modules/warehouse/i18n/es.json";
import fr from "@/modules/warehouse/i18n/fr.json";
import pl from "@/modules/warehouse/i18n/pl.json";
import pt from "@/modules/warehouse/i18n/pt.json";

const post = vi.fn();
vi.mock("@/lib/api/client", () => ({
  api: { post: (...a: unknown[]) => post(...a) },
}));

/** The mapping grid is a Radix Select per field; what this spec needs from it
 *  is one mapped column, so it says so directly. */
vi.mock("./ColumnMappingForm", () => ({
  ColumnMappingForm: ({
    onChange,
  }: {
    onChange: (field: string, value: string) => void;
  }) => (
    <button type="button" onClick={() => onChange("name", "nazwa")}>
      map name
    </button>
  ),
}));

const DOC_ID = "11111111-1111-1111-1111-111111111111";

type Target =
  | { documentId: string }
  | {
      documentType: string;
      sourceLocationId?: string;
      holdsUnsavedWork?: boolean;
    };

function renderModal(
  onImported = vi.fn(),
  target: Target = { documentId: DOC_ID },
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <DocumentImportModal
          {...target}
          onClose={vi.fn()}
          onImported={onImported}
        />
      </I18nextProvider>
    </QueryClientProvider>,
  );
  return { invalidate, onImported };
}

async function reachMapping() {
  post.mockResolvedValueOnce({
    data: {
      headers: ["nazwa", "ilosc"],
      preview_rows: [{ nazwa: "Mąka", ilosc: 2 }],
      total_rows: 1,
    },
  });
  const input = document.getElementById(
    "document-import-file-input",
  ) as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File(["x"], "linie.csv")] },
  });
  await screen.findByRole("button", { name: "map name" });
  fireEvent.click(screen.getByRole("button", { name: "map name" }));
}

const DOCSTUBS_USER: User = {
  permissions: [],
  id: "u1",
  email: "docstubs@example.com",
  full_name: "Documents Only",
  role: "user",
  is_superuser: false,
  is_active: true,
  is_blocked: false,
  preferred_language: "en",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

describe("DocumentImportModal", () => {
  beforeEach(() => {
    post.mockReset();
    vi.spyOn(toast, "success").mockImplementation(() => "");
    vi.spyOn(toast, "warning").mockImplementation(() => "");
    vi.spyOn(toast, "error").mockImplementation(() => "");
  });

  afterEach(() => {
    useAuthStore.setState({ user: null, isAuthenticated: false });
  });

  it("opens on the tab its caller names, and on the file otherwise", () => {
    const { unmount } = render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nextProvider i18n={i18n}>
          <DocumentImportModal
            documentId={DOC_ID}
            initialSource="paste"
            onClose={vi.fn()}
          />
        </I18nextProvider>
      </QueryClientProvider>,
    );
    expect(
      screen.getByRole("tab", { name: "Paste from clipboard" }),
    ).toHaveAttribute("aria-selected", "true");
    unmount();

    renderModal();
    expect(screen.getByRole("tab", { name: "Upload file" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("re-reads the document it just wrote to", async () => {
    // The import is a write through an endpoint of its own. Nothing
    // invalidated the document, so the card behind this sheet went on saying
    // "1 line · plan 5" over a document that had three, until a reload.
    const { invalidate, onImported } = renderModal();
    await reachMapping();

    post.mockResolvedValueOnce({
      data: {
        imported: 3,
        matched: 1,
        unmatched: 2,
        stubs_created: 0,
        failed: 0,
        errors: [],
        no_stock: [],
        lines: [],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Import/i }));

    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: queryKeys.documents.detail(DOC_ID),
      });
    });
    expect(onImported).toHaveBeenCalled();
  });

  it("imports a sheet whose only product column is a code", async () => {
    // "code,quantity" maps the code to SKU and leaves Name empty; the backend
    // finds the product by SKU, so Import must not insist on a Name column.
    renderModal();
    post.mockResolvedValueOnce({
      data: {
        headers: ["code", "quantity"],
        preview_rows: [{ code: "FLOUR-550", quantity: 2 }],
        total_rows: 1,
      },
    });
    const input = document.getElementById(
      "document-import-file-input",
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["x"], "linie.csv")] },
    });
    await screen.findByRole("button", { name: "map name" });

    post.mockResolvedValueOnce({
      data: {
        imported: 1,
        matched: 1,
        unmatched: 0,
        stubs_created: 0,
        failed: 0,
        errors: [],
        no_stock: [],
        lines: [],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Import/i }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(toast.error).not.toHaveBeenCalled();
    const body = post.mock.calls[1][1] as FormData;
    expect(JSON.parse(body.get("mapping_json") as string)).toMatchObject({
      name: "",
      sku: "code",
    });
  });

  it("names the product each matched row became", async () => {
    renderModal();
    await reachMapping();

    post.mockResolvedValueOnce({
      data: {
        imported: 1,
        matched: 1,
        unmatched: 0,
        stubs_created: 0,
        failed: 0,
        errors: [],
        no_stock: [],
        lines: [
          { id: "l1", name: "Mąka", product_name: "Mąka pszenna typ 500" },
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Import/i }));

    expect(
      await screen.findByText("Mąka → Mąka pszenna typ 500"),
    ).toBeInTheDocument();
  });

  it("says what was matched and what was not when rows are left behind", async () => {
    // "Imported 3 lines" over a sheet where two rows never reached a product
    // reads as success. The toast names both counts so nobody posts a
    // delivery missing rows they never heard about.
    renderModal();
    await reachMapping();

    post.mockResolvedValueOnce({
      data: {
        imported: 3,
        matched: 1,
        unmatched: 2,
        stubs_created: 0,
        failed: 0,
        errors: [],
        no_stock: [],
        lines: [],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Import/i }));

    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith("1 matched · 2 unmatched"),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("reads the rows for a document not saved yet and hands the lines back", async () => {
    // The create form had no import: there was no draft to write into. The
    // rows are read for the type and shelf being written, and nothing is
    // written to any document.
    const onImported = vi.fn();
    const { invalidate } = renderModal(onImported, {
      documentType: "OUT",
      sourceLocationId: "shelf-1",
    });
    await reachMapping();

    const result = {
      imported: 1,
      matched: 1,
      unmatched: 0,
      stubs_created: 0,
      failed: 0,
      errors: [],
      no_stock: [],
      lines: [{ id: "l1", name: "Mąka", quantity: "2", item_id: "rec-1" }],
    };
    post.mockResolvedValueOnce({ data: result });
    fireEvent.click(screen.getByRole("button", { name: /Import/i }));

    await waitFor(() => expect(onImported).toHaveBeenCalledWith(result));
    const [url, body] = post.mock.calls[1] as [string, FormData];
    expect(url).toBe("/warehouse/import/lines");
    expect(body.get("type")).toBe("OUT");
    expect(body.get("source_location_id")).toBe("shelf-1");
    expect(invalidate).not.toHaveBeenCalled();
  });

  describe("what a session that ended says", () => {
    // Into a document not saved yet the rows are only read and nothing is
    // written, unless unmatched rows found products; the client words the
    // refusal from `readOnly`. Into a saved document the import writes lines.
    const unsaved = { documentType: "IN" };
    const lastPost = () => post.mock.calls[post.mock.calls.length - 1];
    const asUser = (permissions: string[]) =>
      useAuthStore.setState({
        user: { ...DOCSTUBS_USER, permissions },
        isAuthenticated: true,
      });
    const importResult = {
      data: {
        imported: 0,
        matched: 0,
        unmatched: 0,
        stubs_created: 0,
        failed: 0,
        errors: [],
        no_stock: [],
        lines: [],
      },
    };

    it("is a read for a file imported into an unsaved document", async () => {
      asUser(["warehouse:read", "warehouse:write", "items:write"]);
      renderModal(vi.fn(), unsaved);
      await reachMapping();
      post.mockResolvedValueOnce(importResult);
      fireEvent.click(screen.getByRole("button", { name: /Import/i }));

      await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
      expect(lastPost()[0]).toBe("/warehouse/import/lines");
      expect(lastPost()[2]).toEqual({ readOnly: true });
    });

    it("keeps saying the work was not saved when the form already holds some", async () => {
      asUser(["warehouse:read", "warehouse:write"]);
      renderModal(vi.fn(), { ...unsaved, holdsUnsavedWork: true });
      await reachMapping();
      post.mockResolvedValueOnce(importResult);
      fireEvent.click(screen.getByRole("button", { name: /Import/i }));

      await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
      expect(lastPost()[2]).toEqual({ readOnly: false });
    });

    it("keeps saying so for pasted rows into a form that holds work", async () => {
      asUser(["warehouse:read", "warehouse:write"]);
      renderModal(vi.fn(), { ...unsaved, holdsUnsavedWork: true });
      fireEvent.mouseDown(
        screen.getByRole("tab", { name: /paste from clipboard/i }),
      );
      fireEvent.change(
        screen.getByRole("textbox", { name: /paste from clipboard/i }),
        { target: { value: "nazwa\tilosc\nMąka\t2" } },
      );
      post.mockResolvedValueOnce({
        data: {
          headers: ["nazwa", "ilosc"],
          preview_rows: [{ nazwa: "Mąka", ilosc: 2 }],
          total_rows: 1,
        },
      });
      fireEvent.click(screen.getByRole("button", { name: "Parse" }));
      fireEvent.click(await screen.findByRole("button", { name: "map name" }));
      post.mockResolvedValueOnce(importResult);
      fireEvent.click(screen.getByRole("button", { name: /Import/i }));

      await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
      expect(lastPost()[2]).toEqual({ readOnly: false });
    });

    it("is a write for a file that also creates products", async () => {
      asUser(["warehouse:read", "warehouse:write", "items:write"]);
      renderModal(vi.fn(), unsaved);
      await reachMapping();
      fireEvent.click(screen.getByRole("checkbox"));
      post.mockResolvedValueOnce(importResult);
      fireEvent.click(screen.getByRole("button", { name: /Import/i }));

      await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
      expect(lastPost()[2]).toEqual({ readOnly: false });
    });

    it("is a read for pasted rows imported into an unsaved document", async () => {
      asUser(["warehouse:read", "warehouse:write"]);
      renderModal(vi.fn(), unsaved);
      fireEvent.mouseDown(
        screen.getByRole("tab", { name: /paste from clipboard/i }),
      );
      fireEvent.change(
        screen.getByRole("textbox", { name: /paste from clipboard/i }),
        { target: { value: "nazwa\tilosc\nMąka\t2" } },
      );
      post.mockResolvedValueOnce({
        data: {
          headers: ["nazwa", "ilosc"],
          preview_rows: [{ nazwa: "Mąka", ilosc: 2 }],
          total_rows: 1,
        },
      });
      fireEvent.click(screen.getByRole("button", { name: "Parse" }));
      fireEvent.click(await screen.findByRole("button", { name: "map name" }));
      post.mockResolvedValueOnce(importResult);
      fireEvent.click(screen.getByRole("button", { name: /Import/i }));

      await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
      expect(lastPost()[0]).toBe("/warehouse/import/lines/paste");
      expect(lastPost()[2]).toEqual({ readOnly: true });
    });

    it("is a write for pasted rows that also create products", async () => {
      asUser(["warehouse:read", "warehouse:write", "items:write"]);
      renderModal(vi.fn(), unsaved);
      fireEvent.mouseDown(
        screen.getByRole("tab", { name: /paste from clipboard/i }),
      );
      fireEvent.change(
        screen.getByRole("textbox", { name: /paste from clipboard/i }),
        { target: { value: "nazwa\tilosc\nMąka\t2" } },
      );
      post.mockResolvedValueOnce({
        data: {
          headers: ["nazwa", "ilosc"],
          preview_rows: [{ nazwa: "Mąka", ilosc: 2 }],
          total_rows: 1,
        },
      });
      fireEvent.click(screen.getByRole("button", { name: "Parse" }));
      fireEvent.click(await screen.findByRole("button", { name: "map name" }));
      fireEvent.click(screen.getByRole("checkbox"));
      post.mockResolvedValueOnce(importResult);
      fireEvent.click(screen.getByRole("button", { name: /Import/i }));

      await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
      expect(lastPost()[2]).toEqual({ readOnly: false });
    });

    it("is left to the client for a saved document, which the import writes into", async () => {
      renderModal();
      await reachMapping();
      post.mockResolvedValueOnce(importResult);
      fireEvent.click(screen.getByRole("button", { name: /Import/i }));

      await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
      expect(lastPost()[0]).toBe(`/warehouse/documents/${DOC_ID}/import-lines`);
      expect(lastPost()).toHaveLength(2);
    });
  });

  it("does not re-read the document when the import failed", async () => {
    const { invalidate, onImported } = renderModal();
    await reachMapping();

    post.mockRejectedValueOnce(new Error("nope"));
    fireEvent.click(screen.getByRole("button", { name: /Import/i }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(onImported).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalledWith({
      queryKey: queryKeys.documents.detail(DOC_ID),
    });
  });

  it("refuses a sheet above the limit with one toast and sends nothing", async () => {
    renderModal();
    const input = document.getElementById(
      "document-import-file-input",
    ) as HTMLInputElement;
    const huge = new File(["x"], "linie.csv");
    Object.defineProperty(huge, "size", { value: 11 * 1024 * 1024 });

    fireEvent.change(input, { target: { files: [huge] } });

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "File too large. Maximum size: 10 MB",
      ),
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
  });

  it("goes back to the drop zone when the file could not be read", async () => {
    renderModal();
    post.mockRejectedValueOnce(new Error("nope"));
    const input = document.getElementById(
      "document-import-file-input",
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["x"], "linie.csv")] },
    });

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Failed to analyze file"),
    );
    expect(
      await screen.findByText("Drop CSV or XLSX file here, or click to browse"),
    ).toBeInTheDocument();
    // An unread file is not an empty one: no name, no "0 rows", no mapping.
    expect(screen.queryByText("linie.csv")).not.toBeInTheDocument();
    expect(screen.queryByText(/\b0 rows\b/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "map name" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the pasted sheet in the box when its analysis fails", async () => {
    // A refused sheet is still the reader's to correct: the text and the Parse
    // button stay as they were left, so nothing has to be copied again.
    renderModal();
    fireEvent.mouseDown(
      screen.getByRole("tab", { name: /paste from clipboard/i }),
    );
    const text = "nazwa\tilosc\nMąka\t2";
    fireEvent.change(
      screen.getByRole("textbox", { name: /paste from clipboard/i }),
      { target: { value: text } },
    );

    post.mockRejectedValueOnce(new Error("nope"));
    fireEvent.click(screen.getByRole("button", { name: "Parse" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Failed to parse pasted text"),
    );
    expect(
      screen.getByRole("textbox", { name: /paste from clipboard/i }),
    ).toHaveValue(text);
    expect(screen.getByRole("button", { name: "Parse" })).toBeEnabled();

    post.mockResolvedValueOnce({
      data: {
        headers: ["nazwa", "ilosc"],
        preview_rows: [{ nazwa: "Mąka", ilosc: 2 }],
        total_rows: 1,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Parse" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][0]).toBe("/warehouse/import/parse-paste");
    expect(post.mock.calls[1][1]).toEqual({ text });
  });

  function parse(text: string, data: Record<string, unknown>) {
    fireEvent.mouseDown(
      screen.getByRole("tab", { name: /paste from clipboard/i }),
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: /paste from clipboard/i }),
      { target: { value: text } },
    );
    post.mockResolvedValueOnce({ data });
    fireEvent.click(screen.getByRole("button", { name: "Parse" }));
  }

  it("keeps a paste with no row under its column names in the box, and says why", async () => {
    // One pasted row is read as the column names, which leaves nothing to map.
    renderModal();
    parse("Flour\t2", { headers: [], preview_rows: [], total_rows: 0 });

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(en.import.noRows, {
        id: "document-import-no-rows",
      }),
    );
    expect(
      screen.getByRole("textbox", { name: /paste from clipboard/i }),
    ).toHaveValue("Flour\t2");
    expect(
      screen.queryByRole("button", { name: "map name" }),
    ).not.toBeInTheDocument();

    // The corrected paste takes the refusal off the screen.
    const dismiss = vi.spyOn(toast, "dismiss");
    parse("name\nFlour", {
      headers: ["name"],
      preview_rows: [{ name: "Flour" }],
      total_rows: 1,
    });
    await screen.findByRole("button", { name: "map name" });
    expect(dismiss).toHaveBeenCalledWith("document-import-no-rows");
  });

  it("stays on the drop zone for a file with no row to import", async () => {
    renderModal();
    post.mockResolvedValueOnce({
      data: { headers: ["name"], preview_rows: [], total_rows: 0 },
    });
    fireEvent.change(
      document.getElementById("document-import-file-input") as HTMLInputElement,
      { target: { files: [new File(["name"], "linie.csv")] } },
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(en.import.noRows, {
        id: "document-import-no-rows",
      }),
    );
    expect(screen.getByText(en.import.dropFile)).toBeInTheDocument();
    expect(screen.queryByText("linie.csv")).not.toBeInTheDocument();
  });

  it("goes back from the column matching to the pasted text", async () => {
    renderModal();
    const text = "Flour\t2\nSugar\t3";
    parse(text, {
      headers: ["Flour", "2"],
      preview_rows: [{ Flour: "Sugar", "2": "3" }],
      total_rows: 1,
    });

    // No column is a known name, so the first row was probably goods.
    expect(
      await screen.findByText(en.import.firstLineNote),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(
      screen.getByRole("textbox", { name: /paste from clipboard/i }),
    ).toHaveValue(text);
  });

  it("says nothing about the first line when it holds known column names", async () => {
    renderModal();
    parse("name\tquantity\nFlour\t2", {
      headers: ["name", "quantity"],
      preview_rows: [{ name: "Flour", quantity: "2" }],
      total_rows: 1,
    });

    await screen.findByRole("button", { name: "map name" });
    expect(screen.queryByText(en.import.firstLineNote)).not.toBeInTheDocument();
  });

  it("shows no success mark and no empty table when every row was refused", async () => {
    renderModal();
    await reachMapping();
    post.mockResolvedValueOnce({
      data: {
        imported: 0,
        matched: 0,
        unmatched: 0,
        stubs_created: 0,
        failed: 1,
        errors: [{ row: 1, error: "Not a number" }],
        no_stock: [],
        lines: [],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Import/i }));

    const heading = await screen.findByText("0 lines imported");
    expect(heading.previousElementSibling).toHaveClass("text-red-600");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText(/0 matched,/)).not.toBeInTheDocument();
  });

  it("asks a touch screen to tap, not to drop or click", () => {
    const mouse = window.matchMedia;
    window.matchMedia = (query) => ({
      ...mouse(query),
      matches: query === "(pointer: coarse)",
    });
    try {
      renderModal();
      expect(screen.getByText(en.import.chooseFile)).toBeInTheDocument();
      expect(screen.queryByText(en.import.dropFile)).not.toBeInTheDocument();
    } finally {
      window.matchMedia = mouse;
    }
  });

  it("hides the stub offer from an account without items:write", async () => {
    // Founding templates is items:write work; the modal does not offer a
    // checkbox the backend would refuse.
    useAuthStore.setState({
      user: {
        ...DOCSTUBS_USER,
        permissions: ["warehouse:read", "warehouse:write"],
      },
      isAuthenticated: true,
    });
    renderModal();
    await reachMapping();

    expect(screen.queryByRole("checkbox")).toBeNull();
    // Silence reads as a bug: the screen says why the offer is missing.
    expect(
      screen.getByText(/your account can't create new products/i),
    ).toBeInTheDocument();
  });

  it("offers the stubs to an account holding items:write", async () => {
    useAuthStore.setState({
      user: {
        ...DOCSTUBS_USER,
        permissions: ["warehouse:read", "warehouse:write", "items:write"],
      },
      isAuthenticated: true,
    });
    renderModal();
    await reachMapping();

    expect(screen.getByRole("checkbox")).toBeInTheDocument();
  });

  it("keeps the file and paste panels in one grid cell, so the sheet does not jump between them", () => {
    renderModal();
    // The paste tab is 120px taller than the file tab, but both sit in one grid cell, so the
    // sheet keeps its size on every switch.
    const panels = screen.getAllByRole("tabpanel", { hidden: true });
    expect(panels).toHaveLength(2);
    for (const panel of panels) {
      expect(panel.className).toContain("col-start-1");
      expect(panel.parentElement?.className).toContain("grid");
    }
  });
});

describe("guessMapping", () => {
  it("maps the headers a pasted sheet usually carries", () => {
    expect(
      guessMapping(["name", "quantity", "barcode", "batch", "expiry date"]),
    ).toEqual({
      name: "name",
      quantity: "quantity",
      barcode: "barcode",
      sku: "",
      uom_symbol: "",
      unit_price: "",
      tax_rate: "",
      batch_number: "batch",
      expiry_date: "expiry date",
      brand: "",
    });
  });

  it("folds accents and accepts Polish header names", () => {
    const mapping = guessMapping(["Nazwa", "Ilość", "Data ważności"]);
    expect(mapping.name).toBe("Nazwa");
    expect(mapping.quantity).toBe("Ilość");
    expect(mapping.expiry_date).toBe("Data ważności");
  });

  it("reads the expiry date under the name the screens give it", () => {
    expect(guessMapping(["Nazwa", "Ilość", "Ważne do"]).expiry_date).toBe(
      "Ważne do",
    );
  });

  it.each([
    ["en", en],
    ["pl", pl],
    ["de", de],
    ["fr", fr],
    ["es", es],
    ["pt", pt],
  ])("reads the columns of its own paste example (%s)", (_language, bundle) => {
    const headers = bundle.import.pastePlaceholder.split("\n")[0]!.split("\t");
    const mapping = guessMapping(headers);
    expect([mapping.name, mapping.quantity, mapping.barcode]).toEqual(headers);
  });

  it("leaves a header it does not know unmapped", () => {
    const mapping = guessMapping(["name", "quantity", "magic column"]);
    expect(Object.values(mapping)).not.toContain("magic column");
  });

  it("never maps one column to two fields", () => {
    // "code" is an SKU alias and nothing else; a sheet with "code" and "sku"
    // gives the one column to SKU and leaves the other unmatched.
    const mapping = guessMapping(["name", "code", "sku"]);
    expect([mapping.sku]).toContain("code");
    expect(
      Object.values(mapping).filter((value) => value === "code"),
    ).toHaveLength(1);
  });
});
