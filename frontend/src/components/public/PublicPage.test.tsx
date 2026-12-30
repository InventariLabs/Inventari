import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PublicPageFrame } from "./PublicPage";

function frame(heading?: "owner" | "title") {
  render(
    <PublicPageFrame
      owner={{ name: "School No. 4" }}
      title="For the shelter"
      heading={heading}
      footer={null}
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
});
