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
