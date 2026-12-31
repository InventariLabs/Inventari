import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { useRouteAnnouncement } from "./useRouteAnnouncement";

function Shell({ path, leaving }: { path: string; leaving: boolean }) {
  const said = useRouteAnnouncement(path);
  return (
    <>
      <button>Header</button>
      <main id="main-content">{leaving && <button>Open</button>}</main>
      <output>{said}</output>
    </>
  );
}

describe("useRouteAnnouncement", () => {
  beforeEach(() => {
    document.title = "Partner";
  });

  it("picks up focus lost when the page being left goes after the address", async () => {
    const { rerender } = render(<Shell path="/list" leaving />);
    screen.getByRole("button", { name: "Open" }).focus();

    // The new page is still loading: the old one, and focus, are still there.
    rerender(<Shell path="/record" leaving />);
    expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();
    rerender(<Shell path="/record" leaving={false} />);

    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
  });

  it("leaves focus where the reader has since put it", async () => {
    const { rerender } = render(<Shell path="/list" leaving={false} />);
    rerender(<Shell path="/record" leaving={false} />);
    screen.getByRole("button", { name: "Header" }).focus();

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Partner"),
    );

    expect(screen.getByRole("button", { name: "Header" })).toHaveFocus();
  });

  it("does not pull focus into the page once someone has dropped it", async () => {
    const { rerender } = render(<Shell path="/list" leaving={false} />);
    rerender(<Shell path="/record" leaving={false} />);
    // A press on a bare spot, or a picker between two of its own controls.
    screen.getByRole("main").blur();

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Partner"),
    );

    expect(document.body).toHaveFocus();
  });
});
