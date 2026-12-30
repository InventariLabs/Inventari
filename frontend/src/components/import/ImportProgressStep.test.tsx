import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { ImportProgressStep } from "./ImportProgressStep";
import type { ImportOutcome } from "./types";

const texts = {
  waitText: "Please wait while we process your products.",
  addedText: (count: number) => `Added ${count} products.`,
};

describe("ImportProgressStep", () => {
  it("renders loading state", () => {
    render(
      <ImportProgressStep isProcessing={true} importResult={null} {...texts} />,
    );
    expect(screen.getByText("Importing Data…")).toBeInTheDocument();
    expect(
      screen.getByText(/Please wait while we process/),
    ).toBeInTheDocument();
  });

  it.each([
    [true, "file-spreadsheet", "database"],
    [false, "database", "file-spreadsheet"],
  ])(
    "draws the icon of what is being read (a sheet: %s)",
    (fromSheet, drawn, absent) => {
      const { container } = render(
        <ImportProgressStep
          isProcessing={true}
          importResult={null}
          fromSheet={fromSheet}
          {...texts}
        />,
      );
      expect(container.querySelector(`.lucide-${drawn}`)).toBeInTheDocument();
      expect(container.querySelector(`.lucide-${absent}`)).toBeNull();
    },
  );

  it("shows how many rows a long import has got through", () => {
    render(
      <ImportProgressStep
        isProcessing={true}
        importResult={null}
        progress={{ processed: 300, total: 1200 }}
        {...texts}
      />,
    );
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "25");
    expect(screen.getByText("Rows: 300 / 1200")).toBeInTheDocument();
  });

  it("shows no bar until the server has reported a count", () => {
    render(
      <ImportProgressStep
        isProcessing={true}
        importResult={null}
        progress={null}
        {...texts}
      />,
    );
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("gives the rows updated and left alone a tile, so the tiles add up", () => {
    const result: ImportOutcome = {
      total: 7,
      imported: 1,
      updated: 1,
      skipped: 3,
      failed: 2,
      errors: [],
    };
    render(
      <ImportProgressStep
        isProcessing={false}
        importResult={result}
        {...texts}
      />,
    );
    const tile = (label: string) =>
      Number(screen.getByText(label).nextSibling?.textContent);
    expect(tile("Updated")).toBe(1);
    expect(tile("Left alone")).toBe(3);
    expect(
      tile("Imported") + tile("Updated") + tile("Left alone") + tile("Failed"),
    ).toBe(tile("Total"));
  });

  it("renders completed result with the server's numbers", () => {
    const mockResult: ImportOutcome = {
      total: 5,
      imported: 5,
      failed: 0,
      errors: [],
    };

    render(
      <ImportProgressStep
        isProcessing={false}
        importResult={mockResult}
        {...texts}
      />,
    );

    expect(screen.getByText("Import complete")).toBeInTheDocument();
    expect(screen.getByText("Added 5 products.")).toBeInTheDocument();
    // TOTAL and IMPORTED tiles both read the server's fields, not a
    // phantom `count`.
    expect(screen.getAllByText("5").length).toBeGreaterThanOrEqual(2);
  });

  it("names every refused row with its reason", () => {
    const mockResult: ImportOutcome = {
      total: 7,
      imported: 5,
      failed: 2,
      errors: [
        { row: 2, error: "Error 1" },
        { row: 4, error: "Error 2" },
      ],
    };

    render(
      <ImportProgressStep
        isProcessing={false}
        importResult={mockResult}
        {...texts}
      />,
    );

    expect(screen.getByText("First few errors")).toBeInTheDocument();
    expect(screen.getByText("Error 1")).toBeInTheDocument();
    expect(screen.getByText("Error 2")).toBeInTheDocument();
    expect(screen.getByText("#2:")).toBeInTheDocument();
    expect(screen.getByText("#4:")).toBeInTheDocument();
    // The number counts data rows; the list says so, because the person fixes
    // the file in a spreadsheet where the header is row 1.
    expect(
      screen.getByText(/Rows are numbered from the first row of data/),
    ).toBeInTheDocument();
  });

  it("displays stats grid from total/imported/failed", () => {
    const mockResult: ImportOutcome = {
      total: 6,
      imported: 5,
      failed: 1,
      errors: [{ row: 3, error: "Error 1" }],
    };

    render(
      <ImportProgressStep
        isProcessing={false}
        importResult={mockResult}
        {...texts}
      />,
    );

    expect(screen.getByText("Total")).toBeInTheDocument();
    expect(screen.getByText("Imported")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
  });

  it("shows what the entity founded between the counts and the errors", () => {
    const mockResult: ImportOutcome = {
      total: 2,
      imported: 2,
      failed: 0,
      errors: [],
    };

    render(
      <ImportProgressStep
        isProcessing={false}
        importResult={mockResult}
        {...texts}
      >
        <p>2 locations created</p>
      </ImportProgressStep>,
    );

    expect(screen.getByText("2 locations created")).toBeInTheDocument();
  });

  it("takes the entity's summary when it counts more than additions", () => {
    const mockResult: ImportOutcome = {
      total: 3,
      imported: 1,
      failed: 0,
      errors: [],
    };

    render(
      <ImportProgressStep
        isProcessing={false}
        importResult={mockResult}
        summaryText="2 products updated · Added 1 product."
        {...texts}
      />,
    );

    expect(
      screen.getByText("2 products updated · Added 1 product."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Added 1 products.")).not.toBeInTheDocument();
  });

  it("returns null when not processing and no result", () => {
    const { container } = render(
      <ImportProgressStep
        isProcessing={false}
        importResult={null}
        {...texts}
      />,
    );

    expect(container.firstChild).toBeNull();
  });

  // Colour classes cannot be measured in jsdom, so these pin which token
  // carries the text: the status tints flip to dark fills in dark mode, and a
  // ramp step on top of one (accent-400, red-700) was 1.8-2.5:1 there.
  it("colours the imported and refused counts with the text half of their status pair", () => {
    const mockResult: ImportOutcome = {
      total: 7,
      imported: 5,
      failed: 2,
      errors: [{ row: 2, error: "Error 1" }],
    };

    render(
      <ImportProgressStep
        isProcessing={false}
        importResult={mockResult}
        {...texts}
      />,
    );

    expect(screen.getByText("Imported").nextElementSibling).toHaveClass(
      "text-on-success",
    );
    expect(screen.getByText("Failed").nextElementSibling).toHaveClass(
      "text-on-danger",
    );
    expect(screen.getByText("Error 1").closest("li")).toHaveClass(
      "text-on-danger",
    );
  });

  it("counts every refusal beside the few it lists", () => {
    render(
      <ImportProgressStep
        isProcessing={false}
        importResult={{
          total: 30,
          imported: 18,
          failed: 12,
          errors: [{ row: 2, error: "Unknown unit" }],
          refused_file: { filename: "a-refused.csv", content_base64: "" },
        }}
        {...texts}
      />,
    );

    expect(
      screen.getByText("Showing 1 of 12 refused rows."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download refused rows" }),
    ).toBeInTheDocument();
  });
});
