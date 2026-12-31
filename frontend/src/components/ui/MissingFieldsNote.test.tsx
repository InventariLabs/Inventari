import { describe, expect, it } from "vitest";
import { render, screen } from "@/test/utils";
import { MissingFieldsNote } from "./MissingFieldsNote";

describe("MissingFieldsNote", () => {
  it("ends with one mark when a field is named by a question", () => {
    render(<MissingFieldsNote id="note" fields={["How much came out?"]} />);

    expect(screen.getByText(/came out/)).toHaveTextContent(
      /^Fill in: How much came out\?$/,
    );
  });

  it("ends a list of names with a full stop", () => {
    render(<MissingFieldsNote id="note" fields={["Name", "Day"]} />);

    expect(screen.getByText(/Name/)).toHaveTextContent(
      /^Fill in: Name, Day\.$/,
    );
  });
});
