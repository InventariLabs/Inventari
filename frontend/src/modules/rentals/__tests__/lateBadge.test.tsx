import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { withLanguage } from "@/test/mocks/i18n";

import { BookingStateBadge } from "../components/BookingStateBadge";

describe("the late badge names the size of the delay", () => {
  it.each([
    [9, "9 minut po terminie"],
    [5 * 60, "5 godz. po terminie"],
    [26 * 60, "1 dzień 2 godz. po terminie"],
    [3 * 24 * 60, "3 dni po terminie"],
  ])("reads %i minutes late in Polish as %s", async (minutes, expected) => {
    await withLanguage("pl", () => {
      render(
        <BookingStateBadge status="PICKED_UP" isLate lateMinutes={minutes} />,
      );
      expect(screen.getByText(expected)).toBeInTheDocument();
    });
  });

  it("keeps the plain word when the server sends no count", () => {
    render(<BookingStateBadge status="PICKED_UP" isLate />);
    expect(screen.getByText("Late")).toBeInTheDocument();
  });
});
