import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { server } from "@/test/mocks/server";
import { SignInRefusal } from "./SignInRefusal";

const GUIDE = { name: "Set-up steps for Microsoft" };

/** The server answers with what it was asked, so the question can be read. */
function renderRefusal(code: string, trial: boolean) {
  server.use(
    http.get("/api/v1/auth/provider/refusal", ({ request }) =>
      HttpResponse.json({ message: new URL(request.url).search }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/?signInError=${code}`]}>
        <SignInRefusal trial={trial} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return screen.findByRole("alert");
}

describe("SignInRefusal", () => {
  it("asks for the administrator's words and links to the step after a trial", async () => {
    const alert = await renderRefusal("outside_email_claim_missing", true);

    expect(alert).toHaveTextContent("trial=true");
    expect(screen.getByRole("link", GUIDE)).toHaveAttribute(
      "href",
      expect.stringMatching(/SIGN_IN_PROVIDER\.md#microsoft-entra-id$/),
    );
  });

  it("shows nobody at the sign-in screen the guide", async () => {
    const alert = await renderRefusal("outside_email_claim_missing", false);

    expect(alert).not.toHaveTextContent("trial");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("links to the guide for the missing claim alone", async () => {
    await renderRefusal("outside_email_domain_unverified", true);

    expect(screen.queryByRole("link")).toBeNull();
  });
});
