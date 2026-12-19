/**
 * The language menu offers every language the app ships as an equal: each
 * arrives with its own name and nothing else. A language the community class
 * marks carries the share of the interface it holds; none does, so Portuguese
 * stands beside the other five with no mark and no percentage.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { LanguageSelector } from "@/components/LanguageSelector";
import { LANGUAGES, communityCoverage } from "@/i18n/languages";

describe("LanguageSelector", () => {
  it("shares the header trigger height of the theme picker", () => {
    render(<LanguageSelector />);
    expect(screen.getByRole("button", { name: /Language/ })).toHaveClass(
      "min-h-11",
      "md:min-h-0",
      "md:h-8",
    );
  });

  it("lists Português (Brasil) plain, like every other language", async () => {
    render(<LanguageSelector />);

    await userEvent.click(screen.getByRole("button", { name: /Language/ }));

    const portuguese = screen.getByRole("button", { name: /Português/ });
    expect(within(portuguese).queryByText(/community/i)).toBeNull();
    expect(within(portuguese).queryByText(/%/)).toBeNull();

    const polish = screen.getByRole("button", { name: "Polski" });
    expect(within(polish).queryByText(/community/i)).toBeNull();
  });

  it("keeps its trigger out of an inline line box so header icons share a centre line", () => {
    render(<LanguageSelector />);

    const trigger = screen.getByRole("button", { name: /Language/ });
    expect(trigger.parentElement).toHaveClass("flex");
  });

  it("marks no language as a community translation", () => {
    for (const language of LANGUAGES) {
      expect(communityCoverage(language.code)).toBeNull();
    }
  });
});
