import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { addDays, format } from "date-fns";
import { tFor, withLanguage } from "@/test/mocks/i18n";
import { mockWideViewport } from "@/test/viewport";
import { formatDate, formatDateNumeric } from "@/utils/formatters";
import { CopyPlanModal } from "./CopyPlanModal";

const t = tFor("recipes");

// Dates sit at a fixed distance from today, so the calendar can never overtake
// them and the copy always starts after the source plan ends.
const day = (offset: number) =>
  format(addDays(new Date(), offset), "yyyy-MM-dd");

function renderModal(over: Partial<Parameters<typeof CopyPlanModal>[0]> = {}) {
  return render(
    <CopyPlanModal
      copyStart={day(7)}
      copyEnd={day(13)}
      planName="Christmas week"
      sourceStart={day(0)}
      sourceEnd={day(6)}
      isPending={false}
      onStartChange={vi.fn()}
      onEndChange={vi.fn()}
      onConfirm={vi.fn()}
      onClose={vi.fn()}
      t={t}
      {...over}
    />,
  );
}

describe("CopyPlanModal — what the copy repeats", () => {
  it("names the plan the meals come from", () => {
    renderModal();
    expect(screen.getByText(/From the plan “Christmas week”\./)).toBeVisible();
    // What happens to the week copied into is said before the dates.
    expect(
      screen.getByText(/Meals already planned in those days stay/),
    ).toBeVisible();
    expect(screen.queryByTestId("copy-plan-overlap")).toBeNull();
  });

  it("says when the chosen range overlaps the source plan", () => {
    renderModal({ copyStart: day(3), copyEnd: day(9) });
    expect(screen.getByTestId("copy-plan-overlap")).toHaveTextContent(
      /overlaps the source plan/i,
    );
  });
});

describe("CopyPlanModal — the copy result reads as a sentence", () => {
  it("starts the Polish toast with a capital letter", async () => {
    await withLanguage("pl", () => {
      const pl = tFor("recipes");
      expect(pl("meal_planner.copy_copied", { count: 4 })).toMatch(
        /^Skopiowano 4 posiłki/,
      );
    });
  });
});

/** The dialog as its page holds it: the dates live outside and come back in. */
function Held({ onConfirm }: { onConfirm: (range: string[]) => void }) {
  const [start, setStart] = useState(day(7));
  const [end, setEnd] = useState(day(13));
  return (
    <CopyPlanModal
      copyStart={start}
      copyEnd={end}
      planName="Christmas week"
      sourceStart={day(0)}
      sourceEnd={day(6)}
      isPending={false}
      onStartChange={setStart}
      onEndChange={setEnd}
      onConfirm={() => onConfirm([start, end])}
      onClose={vi.fn()}
      t={t}
    />
  );
}

describe("CopyPlanModal — the dates saved are the dates shown", () => {
  beforeEach(() => mockWideViewport());

  const copyButton = () => screen.getByRole("button", { name: "Copy" });
  const startField = () => screen.getByRole("combobox", { name: /Start date/ });
  const endField = () => screen.getByRole("combobox", { name: /End date/ });

  /** Replaces a field's text and presses Copy straight from the box. */
  async function typeAndCopy(field: HTMLElement, text: string) {
    const user = userEvent.setup();
    await user.clear(field);
    if (text) await user.type(field, text);
    await user.click(copyButton());
  }

  it("does not copy an end typed before the start, and says why", async () => {
    const onConfirm = vi.fn();
    render(<Held onConfirm={onConfirm} />);

    await typeAndCopy(endField(), formatDateNumeric(day(2)));

    expect(onConfirm).not.toHaveBeenCalled();
    expect(copyButton()).toBeDisabled();
    expect(endField()).toHaveAccessibleDescription(
      `Choose ${formatDate(day(7))} or a later day.`,
    );
  });

  it("names a cleared date on its field", async () => {
    const onConfirm = vi.fn();
    render(<Held onConfirm={onConfirm} />);

    await typeAndCopy(startField(), "");

    expect(onConfirm).not.toHaveBeenCalled();
    expect(copyButton()).toBeDisabled();
    expect(startField()).toHaveAccessibleDescription("Enter a date");
  });

  it("marks the end when the start is moved past it", async () => {
    const onConfirm = vi.fn();
    render(<Held onConfirm={onConfirm} />);

    await typeAndCopy(startField(), formatDateNumeric(day(20)));

    expect(onConfirm).not.toHaveBeenCalled();
    expect(copyButton()).toBeDisabled();
    expect(endField()).toHaveAccessibleDescription(
      `Choose ${formatDate(day(20))} or a later day.`,
    );
  });

  it("takes a refused end once the start moves before it", async () => {
    const onConfirm = vi.fn();
    render(<Held onConfirm={onConfirm} />);
    const user = userEvent.setup();

    await typeAndCopy(endField(), formatDateNumeric(day(2)));
    await user.clear(startField());
    await user.type(startField(), formatDateNumeric(day(1)));
    await user.click(copyButton());

    expect(onConfirm).toHaveBeenCalledWith([day(1), day(2)]);
    expect(endField()).not.toHaveAccessibleDescription();
  });
});
