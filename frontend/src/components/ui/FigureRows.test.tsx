import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { render } from "@/test/utils";
import { FigureRows, type FigureRow } from "./FigureRows";

const rows: FigureRow[] = [
  {
    id: "1",
    severity: "expired",
    title: "APC Smart-UPS · SN-1",
    reason: "return overdue by 1 day",
    where: "James Walker",
    when: "8 Dec 2026",
    href: "/equipment/1",
  },
  {
    id: "2",
    severity: "low",
    title: "ThinkPad · SN-2",
    where: "Ava Brennan",
    href: "/equipment/2",
  },
];

describe("FigureRows", () => {
  it("names each record as a link and says why, where and since when", () => {
    render(<FigureRows rows={rows} />);

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(
      within(items[0]).getByRole("link", { name: "APC Smart-UPS · SN-1" }),
    ).toHaveAttribute("href", "/equipment/1");
    expect(items[0]).toHaveTextContent("return overdue by 1 day");
    expect(items[0]).toHaveTextContent("James Walker");
    expect(items[0]).toHaveTextContent("8 Dec 2026");
  });

  it("colours the reason by severity and leaves a row without one as it is", () => {
    render(<FigureRows rows={rows} />);

    expect(screen.getByText("return overdue by 1 day")).toHaveClass(
      "text-on-danger",
    );
    const second = screen.getAllByRole("listitem")[1];
    expect(second).toHaveTextContent("Ava Brennan");
    expect(second).not.toHaveTextContent("return");
  });
});
