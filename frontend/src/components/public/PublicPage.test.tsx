import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { withLanguage } from "@/test/mocks/i18n";

import { PublicPageFrame } from "./PublicPage";

function frame(heading?: "owner" | "title") {
  render(
    <PublicPageFrame
      owner={{ name: "School No. 4" }}
      title="For the shelter"
      heading={heading}
    >
      {null}
    </PublicPageFrame>,
  );
  return {
    title: screen.getByRole("heading", { level: 1, name: "For the shelter" }),
    owner: screen.getByText("School No. 4"),
  };
}

describe("PublicPageFrame", () => {
  it("leads with whose page it is, unless told otherwise", () => {
    const { title, owner } = frame();

    expect(owner).toHaveClass("text-base");
    expect(title).toHaveClass("text-sm");
  });

  it("leads with the title where that is what the reader came for", () => {
    const { title, owner } = frame("title");

    expect(owner).toHaveClass("text-sm");
    expect(title).toHaveClass("text-xl");
  });

  it.each([
    ["en", "https://inventari.app/?utm_source=public-page"],
    ["pl", "https://inventari.app/pl/?utm_source=public-page"],
    ["de", "https://inventari.app/de/?utm_source=public-page"],
    ["fr", "https://inventari.app/fr/?utm_source=public-page"],
    ["es", "https://inventari.app/es/?utm_source=public-page"],
    ["pt", "https://inventari.app/pt/?utm_source=public-page"],
    // The website has no Russian, so its English page opens.
    ["ru", "https://inventari.app/?utm_source=public-page"],
  ] as const)("names Inventari in English and links to it (%s)", (lang, url) =>
    withLanguage(lang, () => {
      frame();

      const link = screen.getByRole("link", { name: "Inventari" });
      expect(link).toHaveAttribute("href", url);
      expect(link.closest("footer")).toHaveTextContent(
        /^Powered by Inventari$/,
      );
    }),
  );

  it("opens the website in a new tab without telling it the page's address", () => {
    frame();

    const link = screen.getByRole("link", { name: "Inventari" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")?.split(" ")).toEqual(
      expect.arrayContaining(["noopener", "noreferrer"]),
    );
  });
});
