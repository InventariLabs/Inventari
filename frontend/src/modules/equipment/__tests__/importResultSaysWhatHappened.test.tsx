/**
 * A sheet whose every row was refused closed under a green check and
 * "Import complete", above "Imported: 0, Failed: 3". The headline now
 * follows what the run wrote.
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@/test/utils";
import { ImportResultSummary } from "@/modules/equipment/components/ImportResultSummary";

const result = (over: Record<string, unknown>) => ({
  imported: 0,
  failed: 0,
  skipped: 0,
  updated: 0,
  errors: [],
  skipped_serials: [],
  created_locations: [],
  created_categories: [],
  ...over,
});

describe("the import result headline", () => {
  it("does not call a run that wrote nothing complete", () => {
    render(
      <ImportResultSummary
        result={result({
          failed: 1,
          errors: [{ row: 2, error: "No location is named “Shelf 9”" }],
        })}
      />,
    );

    expect(screen.getByText("Nothing was imported")).toBeInTheDocument();
    expect(screen.queryByText("Import complete")).not.toBeInTheDocument();
    expect(
      screen.getByText("Row 2: No location is named “Shelf 9”"),
    ).toBeInTheDocument();
  });

  it("calls a run that wrote everything complete", () => {
    render(<ImportResultSummary result={result({ imported: 2 })} />);

    expect(screen.getByText("Import complete")).toBeInTheDocument();
    expect(screen.queryByText("Nothing was imported")).not.toBeInTheDocument();
  });

  it("does not call a run that refused some rows complete", () => {
    render(
      <ImportResultSummary
        result={result({
          imported: 66,
          failed: 2,
          errors: [{ row: 3, error: "Invalid status: Banana" }],
        })}
      />,
    );

    expect(screen.getByText("Import finished with errors")).toBeInTheDocument();
    expect(screen.queryByText("Import complete")).not.toBeInTheDocument();
  });

  it("names the serial numbers it skipped as duplicates", () => {
    render(
      <ImportResultSummary
        result={result({
          imported: 1,
          skipped: 3,
          skipped_serials: ["SN-A", "SN-B"],
        })}
      />,
    );

    expect(
      screen.getByText("Skipped as duplicates: SN-A, SN-B, …"),
    ).toBeInTheDocument();
  });

  it("leaves the dialog body as the only scroller on a phone", () => {
    render(
      <ImportResultSummary
        result={result({
          failed: 12,
          errors: [
            { row: 2, error: "Invalid status: Banana" },
            { row: 3, error: "Invalid purchase price: abc" },
          ],
          created_locations: ["Shelf 9"],
        })}
      />,
    );

    // A list capped and scrolled inside the dialog body traps the thumb
    // between two areas at 390 px; the dialog body already scrolls.
    const errorList = screen.getByText(/^Row 2:/).parentElement;
    expect(errorList).toHaveClass("sm:max-h-40", "sm:overflow-y-auto");
    expect(errorList).not.toHaveClass("max-h-40", "overflow-y-auto");

    const foundedCard =
      screen.getByText("1 location created").parentElement?.parentElement;
    expect(foundedCard).toHaveClass("sm:max-h-40", "sm:overflow-y-auto");
    expect(foundedCard).not.toHaveClass("max-h-40", "overflow-y-auto");
  });

  it("counts every refusal and hands the refused rows over", () => {
    render(
      <ImportResultSummary
        result={result({
          failed: 25,
          errors: [{ row: 3, error: "Invalid status: Banana" }],
          refused_file: { filename: "a-refused.csv", content_base64: "" },
        })}
      />,
    );

    expect(
      screen.getByText("Showing 1 of 25 refused rows."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download refused rows" }),
    ).toBeInTheDocument();
  });

  it("counts a row once when it names several faults", () => {
    // One row can now carry several faults, and the note says how many
    // *rows* were listed: counting reasons would claim more rows than the
    // import refused and hide the rows the 20-entry cap left out.
    render(
      <ImportResultSummary
        result={result({
          failed: 12,
          errors: [
            { row: 7, error: "Column purchase_price abc is not a price" },
            { row: 7, error: "Invalid status: BOGUS_STATUS" },
            { row: 7, error: "No location is named" },
          ],
        })}
      />,
    );

    expect(
      screen.getByText("Showing 1 of 12 refused rows."),
    ).toBeInTheDocument();
  });
});
