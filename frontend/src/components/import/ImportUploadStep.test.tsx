import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { withLanguage } from "@/test/mocks/i18n";
import { ImportUploadStep } from "./ImportUploadStep";

const grocy = { label: "Import from Grocy", hint: "Your Grocy database file" };

describe("ImportUploadStep", () => {
  it("renders the generic tile and the named source when given one", () => {
    render(<ImportUploadStep onFileSelect={vi.fn()} secondaryUpload={grocy} />);

    expect(screen.getByText("XLSX/CSV file")).toBeInTheDocument();
    expect(screen.getByText("Import from Grocy")).toBeInTheDocument();
  });

  it("renders only the generic tile without a named source", () => {
    render(<ImportUploadStep onFileSelect={vi.fn()} />);

    expect(screen.getByText("XLSX/CSV file")).toBeInTheDocument();
    expect(screen.queryByText("Import from Grocy")).not.toBeInTheDocument();
  });

  it("displays info box with important note", () => {
    render(<ImportUploadStep onFileSelect={vi.fn()} />);

    expect(screen.getByText("Important note")).toBeInTheDocument();
    expect(
      screen.getByText(/Make sure the file has a header row/),
    ).toBeInTheDocument();
  });

  /** The step's copy comes from the translations, so a test in English can tell
   *  a translated string from a literal. */
  it("speaks the interface language, not the language it was written in", async () => {
    await withLanguage("pl", async () => {
      const { unmount } = render(<ImportUploadStep onFileSelect={vi.fn()} />);

      expect(screen.getByText("Ważna uwaga")).toBeInTheDocument();
      expect(screen.queryByText("Important note")).not.toBeInTheDocument();
      unmount();
    });
  });

  it("has hidden file input", () => {
    render(<ImportUploadStep onFileSelect={vi.fn()} />);

    const fileInput = document.getElementById(
      "import-file",
    ) as HTMLInputElement;
    expect(fileInput).toBeInTheDocument();
    expect(fileInput).toHaveAttribute("type", "file");
    expect(fileInput).toHaveAttribute("accept", ".xlsx,.xls,.csv");
  });

  it.each(["XLSX/CSV file", "Import from Grocy"])(
    "opens the file chooser when the %s tile is pressed",
    async (tile) => {
      render(
        <ImportUploadStep onFileSelect={vi.fn()} secondaryUpload={grocy} />,
      );
      const fileInput = document.getElementById("import-file") as HTMLElement;
      const opened = vi.fn((e: Event) => e.preventDefault());
      fileInput.addEventListener("click", opened);

      await userEvent.click(screen.getByText(tile));

      expect(opened).toHaveBeenCalledTimes(1);
    },
  );

  it("gives a source that is not a sheet a picker, a filter and a note of its own", async () => {
    const onFileSelect = vi.fn();
    const onSourceFile = vi.fn();
    render(
      <ImportUploadStep
        onFileSelect={onFileSelect}
        secondaryUpload={{
          ...grocy,
          note: "Grocy keeps it in its data folder.",
          accept: ".db",
          onFileSelect: onSourceFile,
        }}
      />,
    );
    const own = document.getElementById(
      "import-file-secondary",
    ) as HTMLInputElement;
    const sheet = document.getElementById("import-file") as HTMLElement;
    const sheetOpened = vi.fn((e: Event) => e.preventDefault());
    sheet.addEventListener("click", sheetOpened);
    const ownOpened = vi.fn((e: Event) => e.preventDefault());
    own.addEventListener("click", ownOpened);

    await userEvent.click(screen.getByText("Import from Grocy"));
    const file = new File(["x"], "grocy.db");
    // The tile opened the source's own picker, not the sheet's; the upload
    // below clicks the input itself.
    expect(ownOpened).toHaveBeenCalledTimes(1);
    expect(sheetOpened).not.toHaveBeenCalled();
    own.removeEventListener("click", ownOpened);
    await userEvent.upload(own, file);

    expect(
      screen.getByText("Grocy keeps it in its data folder."),
    ).toBeInTheDocument();
    expect(own).toHaveAttribute("accept", ".db");
    expect(onSourceFile).toHaveBeenCalledExactlyOnceWith(file);
    expect(onFileSelect).not.toHaveBeenCalled();
  });

  it("keeps the header-row note with the sheet tile when a source is not a sheet", () => {
    render(
      <ImportUploadStep
        onFileSelect={vi.fn()}
        secondaryUpload={{ ...grocy, accept: ".db", onFileSelect: vi.fn() }}
      />,
    );
    const sheetColumn = screen.getByRole("button", {
      name: /XLSX\/CSV file/,
    }).parentElement as HTMLElement;

    expect(sheetColumn).toHaveTextContent(
      "Make sure the file has a header row",
    );
    expect(sheetColumn).not.toHaveTextContent("Import from Grocy");
    expect(screen.getAllByText("Important note")).toHaveLength(1);
  });

  it("hands the chosen file to the wizard", async () => {
    const onFileSelect = vi.fn();
    render(<ImportUploadStep onFileSelect={onFileSelect} />);
    const file = new File(["a,b"], "stock.csv", { type: "text/csv" });

    await userEvent.upload(
      document.getElementById("import-file") as HTMLInputElement,
      file,
    );

    expect(onFileSelect).toHaveBeenCalledExactlyOnceWith(file);
  });
});

describe("ImportUploadStep's row of sources", () => {
  const tileRow = () =>
    screen.getByRole("button", { name: /XLSX\/CSV file/ }).closest(".grid");

  it("gives a single tile the whole row", () => {
    render(<ImportUploadStep onFileSelect={vi.fn()} />);
    expect(tileRow()).not.toHaveClass("sm:grid-cols-2");
  });

  it("shares the row between two sources", () => {
    render(<ImportUploadStep onFileSelect={vi.fn()} secondaryUpload={grocy} />);
    expect(tileRow()).toHaveClass("sm:grid-cols-2");
  });
});
