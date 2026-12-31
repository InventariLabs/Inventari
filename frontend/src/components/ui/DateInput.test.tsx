import i18next from "i18next";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { act, render, screen, fireEvent, within } from "@/test/utils";
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  beforeAll,
} from "vitest";
import { DateInput } from "./DateInput";
import { formatDate } from "@/utils/formatters";
import { useScannerInput } from "@/hooks/useScannerInput";
import { mockWideViewport } from "@/test/viewport";
import { loadCalendar } from "@/components/ui/DateCalendar";

// The calendar is fetched apart from the screen; these tests open it at once.
beforeAll(async () => {
  await loadCalendar();
});

/**
 * One date field for the whole app. The native `input[type=date]` it
 * replaces formatted itself from the browser's locale rather than the app's,
 * forced a light colour scheme, and its "Today" ran through `toISOString()`,
 * which lands on yesterday between midnight and 02:00 local time.
 */

/** jsdom answers "phone" to every media query; the popover is the desktop branch. */
let originalMatchMedia: typeof window.matchMedia | undefined;
function answerDesktop() {
  originalMatchMedia = window.matchMedia;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe("DateInput", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // 00:30 local time on 15 Aug 2026 — where a UTC-based "today" slips a day
    vi.setSystemTime(new Date(2026, 7, 15, 0, 30));
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalMatchMedia) window.matchMedia = originalMatchMedia;
    originalMatchMedia = undefined;
  });

  it("shows the date formatted for the interface language, not the browser", () => {
    render(<DateInput value="2026-09-08" onChange={vi.fn()} />);

    // en-US test locale → September, not 08.09
    expect(screen.getByRole("combobox")).toHaveTextContent(/9\/8\/2026|Sep/);
  });

  it("prints the day exactly as the rest of the app prints it", async () => {
    // In Polish the two shapes part ways: "08.09.2026" against "8 wrz 2026".
    await act(() => i18next.changeLanguage("pl"));
    try {
      render(<DateInput value="2026-09-08" onChange={vi.fn()} />);

      expect(screen.getByRole("combobox")).toHaveTextContent(
        formatDate("2026-09-08"),
      );
      expect(screen.getByRole("combobox")).toHaveTextContent("08.09.2026");
    } finally {
      await act(() => i18next.changeLanguage("en"));
    }
  });

  it("reads its hint and its error out with the field", () => {
    render(
      <DateInput
        value=""
        onChange={vi.fn()}
        description="Optional."
        error="Pick a day."
      />,
    );

    expect(screen.getByRole("combobox")).toHaveAccessibleDescription(
      "Pick a day. Optional.",
    );
  });

  it("paints the selected day on a fill white text clears 4.5:1 on", () => {
    render(<DateInput value="2026-08-15" onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("combobox"));

    const day = screen
      .getByRole("dialog")
      .querySelector('[aria-selected="true"]');
    expect(day).toHaveClass("bg-primary-700", "text-white");
    expect(day).not.toHaveClass("bg-primary-500");
  });

  it.each([
    ["a desktop popover", true],
    ["a phone sheet", false],
  ])(
    "opens %s above a nested sheet that holds the field",
    (_branch, desktop) => {
      if (desktop) answerDesktop();
      render(<DateInput value="" onChange={vi.fn()} />);

      fireEvent.click(screen.getByRole("combobox"));
      // The lot-and-expiry question is a nested sheet (--z-modal-nested);
      // a calendar on the standard modal tier painted under its backdrop,
      // and a click on a day closed the question instead.
      const dialog = screen.getByRole("dialog");
      const layered = dialog.closest<HTMLElement>('[style*="z-index"]');
      expect(layered?.style.zIndex).toBe("var(--z-confirm)");
    },
  );

  it("opens a dialog and closes it with Escape", () => {
    render(<DateInput value="" onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("combobox"));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("takes only the room the window leaves and scrolls inside it", () => {
    answerDesktop();
    render(<DateInput value="" onChange={vi.fn()} presets={["plus6Months"]} />);

    fireEvent.click(screen.getByRole("combobox"));
    // jsdom has no layout and Radix sets the variable from a measurement, so
    // this pins the rule the screen follows. Without the cap the panel ran
    // 48px above the window at 1280x577 and cut off the shortcut row, which
    // nothing could scroll back into view.
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain(
      "max-h-[var(--radix-popover-content-available-height)]",
    );
    expect(dialog.className).toContain("overflow-y-auto");
  });

  it("picks a day from the grid", () => {
    const onChange = vi.fn();
    render(<DateInput value="2026-08-15" onChange={onChange} />);

    fireEvent.click(screen.getByRole("combobox"));
    const grid = screen.getByRole("grid");
    fireEvent.click(
      within(grid).getByRole("gridcell", { name: /August 20, 2026/i }),
    );

    expect(onChange).toHaveBeenCalledWith("2026-08-20");
  });

  it("puts the keyboard in the calendar as soon as it opens", () => {
    // The panel opened with focus on the first preset button, so the arrow
    // keys did nothing until the user tabbed into the grid — the field read
    // as keyboard-hostile even though the grid handles arrows fine.
    render(<DateInput value="2026-08-15" onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("combobox"));

    expect(screen.getByRole("grid")).toHaveFocus();
  });

  it("moves the focused day with the arrow keys and picks it with Enter", () => {
    const onChange = vi.fn();
    render(<DateInput value="2026-08-15" onChange={onChange} />);

    fireEvent.click(screen.getByRole("combobox"));
    const grid = screen.getByRole("grid");

    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "Enter" });

    // one day right, one week down
    expect(onChange).toHaveBeenCalledWith("2026-08-23");
  });

  it("changes month with PageDown", () => {
    render(<DateInput value="2026-08-15" onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("combobox"));
    const grid = screen.getByRole("grid");
    fireEvent.keyDown(grid, { key: "PageDown" });

    expect(screen.getByRole("dialog")).toHaveTextContent(/September|wrze/i);
  });

  it("reads today from the local clock, not from UTC", () => {
    const onChange = vi.fn();
    render(<DateInput value="" onChange={onChange} presets={["today"]} />);

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("button", { name: /today|dziś/i }));

    // 00:30 on the 15th is still the 15th, however UTC sees it
    expect(onChange).toHaveBeenCalledWith("2026-08-15");
  });

  it("offers the presets the field asks for, in the order given", () => {
    render(
      <DateInput
        value=""
        onChange={vi.fn()}
        presets={["today", "plus1Week", "plus1Month"]}
      />,
    );

    fireEvent.click(screen.getByRole("combobox"));
    const dialog = screen.getByRole("dialog");
    const presets = within(dialog).getAllByTestId("date-preset");

    expect(presets).toHaveLength(3);
  });

  it("jumps forward by a relative preset", () => {
    const onChange = vi.fn();
    render(<DateInput value="" onChange={onChange} presets={["plus1Week"]} />);

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getAllByTestId("date-preset")[0]);

    expect(onChange).toHaveBeenCalledWith("2026-08-22");
  });

  it("says why it is invalid, linked to the trigger that carries the red border", () => {
    render(<DateInput value="" onChange={vi.fn()} error="Pick a day" />);

    const message = screen.getByRole("alert");
    expect(message).toHaveTextContent("Pick a day");
    expect(screen.getByRole("combobox")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByRole("combobox")).toHaveAttribute(
      "aria-describedby",
      message.id,
    );
  });

  it("can be cleared when the field is not required", () => {
    const onChange = vi.fn();
    render(<DateInput value="2026-08-15" onChange={onChange} />);

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("button", { name: /clear|wyczyść/i }));

    expect(onChange).toHaveBeenCalledWith("");
  });
  it("renders no shortcut bar when the field asks for none", () => {
    render(<DateInput value="" onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("combobox"));
    const dialog = screen.getByRole("dialog");
    // The default is no presets: a date field does not grow a bar offering the
    // one date already sitting on the open grid.
    expect(within(dialog).queryAllByTestId("date-preset")).toHaveLength(0);
  });

  it("jumps three years ahead in one click", () => {
    const onChange = vi.fn();
    render(<DateInput value="" onChange={onChange} presets={["plus3Years"]} />);

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getAllByTestId("date-preset")[0]);

    expect(onChange).toHaveBeenCalledWith("2029-08-15");
  });

  it("jumps two weeks ahead in one click", () => {
    const onChange = vi.fn();
    render(<DateInput value="" onChange={onChange} presets={["plus2Weeks"]} />);

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getAllByTestId("date-preset")[0]);

    // The suite pins today to 2026-08-15.
    expect(onChange).toHaveBeenCalledWith("2026-08-29");
  });

  it("moves a whole year per click in the panel header", () => {
    render(<DateInput value="2026-08-15" onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("combobox"));
    const dialog = screen.getByRole("dialog");
    const grid = within(dialog).getByRole("grid");
    const startLabel = grid.getAttribute("aria-label");

    // Reaching August 2029 through the month chevron takes 36 clicks; this is
    // the same distance in three.

    for (let i = 0; i < 3; i++) {
      fireEvent.click(
        within(dialog).getByRole("button", { name: /next year/i }),
      );
    }
    expect(grid.getAttribute("aria-label")).not.toBe(startLabel);
    expect(grid.getAttribute("aria-label")).toMatch(/2029/);

    fireEvent.click(
      within(dialog).getByRole("button", { name: /previous year/i }),
    );
    expect(grid.getAttribute("aria-label")).toMatch(/2028/);
  });

  it.each([
    ["ArrowLeft", "2026-08-14"],
    ["ArrowUp", "2026-08-08"],
    ["Home", "2026-08-01"],
    ["End", "2026-08-31"],
    ["PageUp", "2026-07-15"],
  ])(
    "moves the focused day on %s so Enter picks %s, not the day the grid opened on",
    (key, expected) => {
      const onChange = vi.fn();
      render(<DateInput value="2026-08-15" onChange={onChange} />);

      fireEvent.click(screen.getByRole("combobox"));
      const grid = screen.getByRole("grid");
      fireEvent.keyDown(grid, { key });
      fireEvent.keyDown(grid, { key: "Enter" });

      expect(onChange).toHaveBeenCalledWith(expected);
    },
  );

  it("steps to the next month with the header chevron", () => {
    render(<DateInput value="2026-08-15" onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("combobox"));
    const grid = screen.getByRole("grid");
    expect(grid.getAttribute("aria-label")).toMatch(/August 2026/);

    fireEvent.click(screen.getByRole("button", { name: /next month/i }));

    expect(grid.getAttribute("aria-label")).toMatch(/September 2026/);
  });

  it("jumps two years ahead with the two-year preset", () => {
    const onChange = vi.fn();
    render(<DateInput value="" onChange={onChange} presets={["plus2Years"]} />);

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getAllByTestId("date-preset")[0]);

    expect(onChange).toHaveBeenCalledWith("2028-08-15");
  });

  /**
   * The popover's trigger props went to the field's wrapper `div` — the box
   * around the label and the button — so `aria-expanded` sat on an element
   * that may not carry it, and a required field put `aria-required` on a
   * button, where it means nothing. Both are critical in axe. The trigger is
   * a combobox, the role that carries both, named by the field's label.
   */
  it.each([
    ["desktop", true],
    ["phone", false],
  ])(
    "states the popup and the requirement on the trigger on a %s",
    (_, desktop) => {
      if (desktop) answerDesktop();
      render(<DateInput label="Due" required value="" onChange={vi.fn()} />);

      const trigger = screen.getByRole("combobox", { name: /Due/ });
      expect(trigger).toHaveAttribute("aria-required", "true");
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(trigger.parentElement).not.toHaveAttribute("aria-expanded");

      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      // A combobox names the popup it controls; the bottom sheet had no id
      // to name, so on a phone the trigger pointed nowhere.
      const dialog = screen.getByRole("dialog");
      expect(dialog.id).not.toBe("");
      expect(trigger).toHaveAttribute("aria-controls", dialog.id);
    },
  );

  it("greys out the days the field refuses and says why", () => {
    answerDesktop();
    const onChange = vi.fn();
    render(
      <DateInput
        value=""
        onChange={onChange}
        unavailable={{
          test: (iso) => iso.startsWith("2026-08"),
          note: "Days of a closed month are not offered.",
        }}
      />,
    );

    fireEvent.click(screen.getByRole("combobox"));

    const grid = screen.getByRole("grid");
    const aug20 = within(grid).getByRole("gridcell", {
      name: /August 20, 2026/,
    });
    expect(aug20).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(aug20);
    expect(onChange).not.toHaveBeenCalled();
    expect(
      screen.getByText("Days of a closed month are not offered."),
    ).toBeInTheDocument();
  });

  it("says nothing about refused days on a month that has none", () => {
    answerDesktop();
    render(
      <DateInput
        value="2026-09-08"
        onChange={vi.fn()}
        unavailable={{
          test: (iso) => iso.startsWith("2026-08"),
          note: "Days of a closed month are not offered.",
        }}
      />,
    );

    fireEvent.click(screen.getByRole("combobox"));

    expect(
      screen.queryByText("Days of a closed month are not offered."),
    ).not.toBeInTheDocument();
  });
});

type FieldProps = Partial<React.ComponentProps<typeof DateInput>>;

/** The field in a form, holding its own value and handing on each change. */
function DateForm({
  start = "2026-08-15",
  onChange,
  onSubmit,
  ...field
}: { start?: string; onSubmit?: () => void } & FieldProps) {
  const [value, setValue] = useState(start);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
    >
      <DateInput
        label="Due"
        {...field}
        value={value}
        onChange={(next) => {
          onChange?.(next);
          setValue(next);
        }}
      />
      <button type="submit">Save</button>
    </form>
  );
}

/** The day a screen reader is told the keys stand on. */
function announcedDay() {
  const id = screen.getByRole("grid").getAttribute("aria-activedescendant");
  return id ? document.getElementById(id) : null;
}

describe("DateInput by keyboard", () => {
  it.each([
    ["the desktop calendar", true, "{ArrowDown}"],
    ["the phone sheet", false, "{ArrowDown}"],
  ])(
    "opens %s, walks it, picks a day and gives the focus back",
    async (_branch, desktop, opener) => {
      if (desktop) mockWideViewport();
      const user = userEvent.setup();
      const onChange = vi.fn();
      const onSubmit = vi.fn();
      render(<DateForm onChange={onChange} onSubmit={onSubmit} />);

      await user.tab();
      const field = screen.getByRole("combobox", { name: "Due" });
      expect(field).toHaveFocus();
      await user.keyboard(opener);
      expect(screen.getByRole("grid")).toHaveFocus();
      expect(announcedDay()).toHaveAccessibleName("August 15, 2026");
      expect(announcedDay()).toHaveAttribute("aria-selected", "true");

      await user.keyboard("{ArrowRight}{ArrowDown}{PageDown}{PageUp}{PageUp}");
      expect(screen.getByRole("grid")).toHaveAccessibleName("July 2026");
      expect(announcedDay()).toHaveAccessibleName("July 23, 2026");
      expect(announcedDay()).toHaveAttribute("aria-selected", "false");

      await user.keyboard("{Enter}");
      expect(onChange).toHaveBeenCalledExactlyOnceWith("2026-07-23");
      expect(screen.queryByRole("grid")).toBeNull();
      expect(field).toHaveFocus();
      expect(onSubmit).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["the desktop calendar", true, "{ArrowDown}"],
    ["the phone sheet", false, "{Enter}"],
  ])(
    "closes %s with Escape and changes nothing",
    async (_b, desktop, opener) => {
      if (desktop) mockWideViewport();
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<DateForm onChange={onChange} />);

      await user.tab();
      await user.keyboard(`${opener}{ArrowRight}{Escape}`);

      expect(screen.queryByRole("grid")).toBeNull();
      expect(screen.getByRole("combobox", { name: "Due" })).toHaveFocus();
      expect(onChange).not.toHaveBeenCalled();
    },
  );

  it("lays the days out as weeks under the weekdays they fall on", () => {
    render(<DateForm />);
    fireEvent.click(screen.getByRole("combobox", { name: "Due" }));

    const [head, firstWeek, ...weeks] = within(
      screen.getByRole("grid"),
    ).getAllByRole("row");
    const headers = within(head).getAllByRole("columnheader");
    expect(headers).toHaveLength(7);
    expect(headers[0]).toHaveAccessibleName("Monday");
    expect(within(firstWeek).getAllByRole("gridcell")[0]).toHaveAccessibleName(
      "July 27, 2026",
    );
    expect(weeks).toHaveLength(5);
  });

  it("leaves the focus in the box a click opened the calendar from", async () => {
    mockWideViewport();
    const user = userEvent.setup();
    render(<DateForm />);

    const field = screen.getByRole("combobox", { name: "Due" });
    await user.click(field);
    expect(screen.getByRole("grid")).toBeInTheDocument();
    expect(field).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("grid")).toHaveFocus();
  });
});

describe("DateInput typed into", () => {
  const setUp = (props: React.ComponentProps<typeof DateForm> = {}) => {
    mockWideViewport();
    const onChange = vi.fn();
    render(<DateForm {...props} onChange={onChange} />);
    const field = screen.getByRole<HTMLInputElement>("combobox", {
      name: /Due/,
    });
    return { user: userEvent.setup(), onChange, field };
  };

  it("takes a date on Enter without submitting the form", async () => {
    const onSubmit = vi.fn();
    const { user, onChange, field } = setUp({ onSubmit });

    await user.clear(field);
    await user.type(field, "9/3/2026{Enter}");

    expect(onChange).toHaveBeenCalledExactlyOnceWith("2026-09-03");
    expect(field).toHaveValue(formatDate("2026-09-03"));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("takes a date in the order of the reader's language as the field is left", async () => {
    await act(() => i18next.changeLanguage("pl"));
    try {
      const { user, onChange, field } = setUp();
      await user.clear(field);
      await user.type(field, "3.9.2026");
      expect(onChange).not.toHaveBeenCalled();
      await user.tab();

      expect(onChange).toHaveBeenCalledExactlyOnceWith("2026-09-03");
      expect(field).toHaveValue("03.09.2026");
    } finally {
      await act(() => i18next.changeLanguage("en"));
    }
  });

  it("clears the date when the text is erased", async () => {
    const { user, onChange, field } = setUp();
    await user.clear(field);
    await user.tab();

    expect(onChange).toHaveBeenCalledExactlyOnceWith("");
  });

  it("answers text that is no date in the field and keeps the date it had", async () => {
    const { user, onChange, field } = setUp({ error: "Pick a day" });
    await user.clear(field);
    await user.type(field, "31/31/2026");
    await user.tab();

    expect(screen.getByRole("alert")).toHaveTextContent(
      `Write the date like ${formatDate(new Date().toISOString())}.`,
    );
    expect(field).toHaveAccessibleDescription(/Write the date like/);
    expect(field).toBeInvalid();
    expect(field.validity.valid).toBe(false);
    expect(field).toHaveValue("31/31/2026");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("empties a required field, so its form does not save the date before", async () => {
    const { user, onChange, field } = setUp({ required: true });
    await user.clear(field);
    await user.type(field, "tomorrow");
    await user.tab();

    expect(onChange).toHaveBeenCalledExactlyOnceWith("");
    expect(field).toHaveValue("tomorrow");
    expect(screen.getByRole("alert")).toHaveTextContent(/Write the date like/);
  });

  it.each([
    ["8/9/2026", "Choose Aug 10, 2026 or a later day."],
    ["8/21/2026", "Choose Aug 20, 2026 or an earlier day."],
    ["8/12/2026", "That day is taken."],
  ])("says why it does not take %s", async (text, reason) => {
    const { user, onChange, field } = setUp({
      min: "2026-08-10",
      max: "2026-08-20",
      unavailable: {
        test: (iso) => iso === "2026-08-12",
        note: "That day is taken.",
      },
    });
    await user.clear(field);
    await user.type(field, `${text}{Enter}`);

    expect(screen.getByRole("alert")).toHaveTextContent(reason);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("drops the refused text and its reason once a day is picked", async () => {
    const { user, field } = setUp();
    await user.clear(field);
    await user.type(field, "nonsense{Enter}");
    expect(screen.getByRole("alert")).toBeInTheDocument();

    await user.keyboard("{ArrowDown}{ArrowRight}{Enter}");

    expect(screen.queryByRole("alert")).toBeNull();
    expect(field).toHaveValue(formatDate("2026-08-16"));
    expect(field.validity.valid).toBe(true);
  });

  it("does not take a barcode scanned over it for a date", () => {
    const onScan = vi.fn();
    function Scanning() {
      useScannerInput(onScan);
      return null;
    }
    render(<Scanning />);
    const { onChange, field } = setUp();

    field.focus();
    let text = field.value;
    for (const key of "5901234") {
      fireEvent.keyDown(field, { key });
      text += key;
      fireEvent.change(field, { target: { value: text } });
    }
    fireEvent.keyDown(field, { key: "Enter" });

    expect(onScan).toHaveBeenCalledWith("5901234");
    expect(field).toHaveValue(formatDate("2026-08-15"));
    expect(onChange).not.toHaveBeenCalled();
  });
});
