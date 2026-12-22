import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { fireEvent, render, screen } from "@/test/utils";
import { DocumentFormatSettings } from "./DocumentFormatSettings";

const baseProps = {
  numberingFormat: "{TYPE}/{YEAR}/{SEQ:03d}",
  numberPadding: 3,
  splitsSeries: false,
  typeLabelIN: "PZ",
  typeLabelOUT: "WZ",
  typeLabelINT: "MM",
  typeLabelInternalIn: "PW",
  typeLabelInternalOut: "RW",
  typeLabelCORR: "KOR",
  typeLabelSCRAP: "ZL",
  typeLabelADJ: "",
  onNumberingFormatChange: vi.fn(),
  onNumberPaddingChange: vi.fn(),
  onTypeLabelINChange: vi.fn(),
  onTypeLabelOUTChange: vi.fn(),
  onTypeLabelINTChange: vi.fn(),
  onTypeLabelInternalInChange: vi.fn(),
  onTypeLabelInternalOutChange: vi.fn(),
  onTypeLabelCORRChange: vi.fn(),
  onTypeLabelSCRAPChange: vi.fn(),
  onTypeLabelADJChange: vi.fn(),
};

describe("DocumentFormatSettings — number padding", () => {
  function getPaddingSelect(): HTMLSelectElement {
    const labels = screen.getAllByText("Number padding");
    expect(labels.length).toBeGreaterThan(0);
    const wrapper = labels[0].closest("div");
    const select = wrapper?.parentElement?.querySelector("select");
    if (!select) throw new Error("padding select not found");
    return select as HTMLSelectElement;
  }

  function getNumberingInput(
    value: string = "{TYPE}/{YEAR}/{SEQ:03d}",
  ): HTMLInputElement {
    return screen.getByDisplayValue(value) as HTMLInputElement;
  }

  it("renders the number padding select with the current value", () => {
    render(<DocumentFormatSettings {...baseProps} numberPadding={4} />);

    const select = getPaddingSelect();
    expect(select.value).toBe("4");
  });

  it("shows the short code a blank label falls back to in each number", () => {
    render(<DocumentFormatSettings {...baseProps} />);

    expect(screen.getByPlaceholderText("IN")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("OUT")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("INT")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("IR")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("II")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("COR")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("SCR")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("ADJ")).toBeInTheDocument();
  });

  it("lets scrap documents be named like every other type", async () => {
    const onTypeLabelSCRAPChange = vi.fn();
    const user = userEvent.setup();

    render(
      <DocumentFormatSettings
        {...baseProps}
        typeLabelSCRAP=""
        onTypeLabelSCRAPChange={onTypeLabelSCRAPChange}
      />,
    );

    await user.type(screen.getByPlaceholderText("SCR"), "Z");

    expect(onTypeLabelSCRAPChange).toHaveBeenCalledWith("Z");
  });

  it("lets stock adjustments be named too", async () => {
    const onTypeLabelADJChange = vi.fn();
    const user = userEvent.setup();

    render(
      <DocumentFormatSettings
        {...baseProps}
        onTypeLabelADJChange={onTypeLabelADJChange}
      />,
    );

    await user.type(screen.getByLabelText("Label for Adjustment"), "A");

    expect(onTypeLabelADJChange).toHaveBeenCalledWith("A");
  });

  it("offers 3..6 digit options", () => {
    render(<DocumentFormatSettings {...baseProps} />);

    const select = getPaddingSelect();
    const optionValues = Array.from(select.querySelectorAll("option")).map(
      (o) => o.value,
    );
    expect(optionValues).toEqual(["3", "4", "5", "6"]);
  });

  it("changing padding rewrites the {SEQ:Nd} token in numbering_format", async () => {
    const onNumberPaddingChange = vi.fn();
    const onNumberingFormatChange = vi.fn();
    const user = userEvent.setup();

    render(
      <DocumentFormatSettings
        {...baseProps}
        numberingFormat="{TYPE}/{YEAR}/{SEQ:03d}"
        numberPadding={3}
        onNumberingFormatChange={onNumberingFormatChange}
        onNumberPaddingChange={onNumberPaddingChange}
      />,
    );

    const select = getPaddingSelect();
    await user.selectOptions(select, "5");

    expect(onNumberPaddingChange).toHaveBeenCalledWith(5);
    expect(onNumberingFormatChange).toHaveBeenCalledWith(
      "{TYPE}/{YEAR}/{SEQ:05d}",
    );
  });

  it("changing numbering_format with a new token width updates padding", async () => {
    const onNumberPaddingChange = vi.fn();
    const onNumberingFormatChange = vi.fn();

    render(
      <DocumentFormatSettings
        {...baseProps}
        numberingFormat="{TYPE}/{YEAR}/{SEQ:03d}"
        numberPadding={3}
        onNumberingFormatChange={onNumberingFormatChange}
        onNumberPaddingChange={onNumberPaddingChange}
      />,
    );

    const input = getNumberingInput();
    fireEvent.change(input, { target: { value: "{TYPE}/{YEAR}/{SEQ:06d}" } });

    expect(onNumberingFormatChange).toHaveBeenCalled();
    expect(onNumberPaddingChange).toHaveBeenCalledWith(6);
  });

  it("changing numbering_format without {SEQ:Nd} keeps padding unchanged", async () => {
    const onNumberPaddingChange = vi.fn();
    const onNumberingFormatChange = vi.fn();

    render(
      <DocumentFormatSettings
        {...baseProps}
        numberingFormat="{TYPE}/{YEAR}/{SEQ:04d}"
        numberPadding={4}
        onNumberingFormatChange={onNumberingFormatChange}
        onNumberPaddingChange={onNumberPaddingChange}
      />,
    );

    const input = getNumberingInput("{TYPE}/{YEAR}/{SEQ:04d}");
    fireEvent.change(input, { target: { value: "{TYPE}/{YEAR}/" } });

    expect(onNumberingFormatChange).toHaveBeenCalled();
    expect(onNumberPaddingChange).not.toHaveBeenCalled();
  });
});

describe("DocumentFormatSettings — the example under the format", () => {
  // The hint takes its example from the format, not a fixed label: a profile that // names no label gets the short code (IN) in the example, and one numbering // PZ/<year>/<month>/<four digits> gets that shape.
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");

  it("writes the short code when the profile names no receipt label", () => {
    render(
      <DocumentFormatSettings
        {...baseProps}
        numberingFormat="{TYPE_LABEL}/{YEAR}/{SEQ:03d}"
        typeLabelIN=""
      />,
    );

    expect(screen.getByText(new RegExp(`IN/${year}/001`))).toBeInTheDocument();
  });

  it("follows the month and the padding the format carries", () => {
    render(
      <DocumentFormatSettings
        {...baseProps}
        numberingFormat="{TYPE_LABEL}/{YEAR}/{MONTH}/{SEQ:04d}"
        numberPadding={4}
        typeLabelIN="PZ"
      />,
    );

    expect(
      screen.getByText(new RegExp(`PZ/${year}/${month}/0001`)),
    ).toBeInTheDocument();
  });
});

describe("DocumentFormatSettings — a change that starts a new series", () => {
  it("warns while the draft would change a number prefix", () => {
    render(<DocumentFormatSettings {...baseProps} splitsSeries />);

    expect(screen.getByRole("status")).toHaveTextContent(/new series at 0001/i);
    expect(screen.getByRole("status")).toHaveTextContent(
      /already issued keep their old form/i,
    );
  });

  it("stays quiet while the draft keeps every prefix", () => {
    render(<DocumentFormatSettings {...baseProps} splitsSeries={false} />);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
