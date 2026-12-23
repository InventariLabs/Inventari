import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { AuthLayout } from "./AuthLayout";

describe("AuthLayout on a phone", () => {
  it("lets a long e-mail address wrap inside the card column", () => {
    // A long address is wider than the card at 390px. The column must break
    // inside the token and may shrink to the screen, or the card widens the
    // page and the reader scrolls sideways to read whose session is open.
    const email = "dlugi.adres.uzytkownika.w.biurze.test@osoby.testo";
    render(
      <MemoryRouter>
        <AuthLayout title="Sign in">
          <p>You are signed in as {email}.</p>
        </AuthLayout>
      </MemoryRouter>,
    );

    const line = screen.getByText(/dlugi\.adres/);
    const column = line.closest(".max-w-sm");
    expect(column).not.toBeNull();
    expect(column).toHaveClass("[overflow-wrap:anywhere]");
    expect(column?.parentElement).toHaveClass("min-w-0");
  });
});

describe("AuthLayout for a page of text", () => {
  it("gives the text a readable column instead of a form's, with its heading", () => {
    render(
      <MemoryRouter>
        <AuthLayout title="Privacy" reading>
          <p>What is stored</p>
        </AuthLayout>
      </MemoryRouter>,
    );

    const column = screen.getByText("What is stored").parentElement;
    expect(column).toHaveClass("max-w-2xl");
    expect(column).not.toHaveClass("max-w-sm");
    // The brand panel stays away at every width, so its place as the page's
    // heading falls to the logo above the text.
    const [panel, logo] = screen.getAllByText("Inventari");
    expect(panel.closest(".hidden")).not.toHaveClass("lg:flex");
    expect(logo.tagName).toBe("H1");
    expect(logo.closest("[class*='lg:hidden']")).toBeNull();
  });
});
