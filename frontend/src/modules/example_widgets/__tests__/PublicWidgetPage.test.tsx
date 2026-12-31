/**
 * The example module's page without an account, under the public tree as a
 * visitor gets it: `public.ts` declares it, `PublicApp` mounts it.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import PublicApp from "@/PublicApp";
import { server } from "@/test/mocks/server";

const URL = "/public/example-widgets/widget";
const owner = { name: "Bakery", theme: { "--color-primary-600": "#123456" } };

function open(address = "/public/example-widgets#the-token") {
  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <PublicApp initialEntries={[address]} />
    </QueryClientProvider>,
  );
}

describe("a shared widget", () => {
  it("shows what the link answers, under its own heading and tab title", async () => {
    server.use(
      http.get(URL, ({ request }) =>
        request.headers.get("X-Public-Link") === "the-token"
          ? HttpResponse.json({ name: "Sprocket", quantity: 4, owner })
          : new HttpResponse(null, { status: 404 }),
      ),
    );

    open();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Sprocket" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Quantity: 4")).toBeInTheDocument();
    expect(document.title).toContain("Shared widget");
    expect(screen.getByText("Bakery")).toBeInTheDocument();
    expect(screen.getByText("Shared by Bakery.")).toBeInTheDocument();
    expect(
      document.head.querySelector('meta[name="robots"][content="noindex"]'),
    ).not.toBeNull();
    expect(
      document.documentElement.style.getPropertyValue("--color-primary-600"),
    ).toBe("#123456");
  });

  it("says the link does not work when the server knows nothing by it", async () => {
    server.use(http.get(URL, () => new HttpResponse(null, { status: 404 })));

    open();

    expect(
      await screen.findByText("This link does not work"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("asks the server nothing for an address without a token", async () => {
    const asked = vi.fn(() => new HttpResponse(null, { status: 500 }));
    server.use(http.get(URL, asked));

    open("/public/example-widgets");

    expect(
      await screen.findByText("This link does not work"),
    ).toBeInTheDocument();
    expect(asked).not.toHaveBeenCalled();
  });

  it("offers to try again when the request failed for another reason", async () => {
    let broken = true;
    server.use(
      http.get(URL, () =>
        broken
          ? new HttpResponse(null, { status: 503 })
          : HttpResponse.json({ name: "Gear", quantity: 1, owner }),
      ),
    );

    open();
    const retry = await screen.findByRole("button", { name: "Try again" });
    broken = false;
    await userEvent.click(retry);

    expect(
      await screen.findByRole("heading", { name: "Gear" }),
    ).toBeInTheDocument();
  });
});

describe("a shared widget with a picture", () => {
  const answer = {
    name: "Sprocket",
    quantity: 4,
    picture_url: "/public/pictures?file=sprocket&signature=abc",
    owner: {
      name: "Bakery",
      logo_url: "/public/pictures?file=logo&signature=def",
      address: "12 Harbour Street, Bristol",
    },
  };

  it("shows it with the owner's logo and address, and opens it on a page of its own", async () => {
    server.use(http.get(URL, () => HttpResponse.json(answer)));

    open();

    const picture = await screen.findByRole("img", { name: "Sprocket" });
    expect(picture).toHaveAttribute("src", answer.picture_url);
    expect(screen.getByText("12 Harbour Street, Bristol")).toBeInTheDocument();
    // The name beside it says whose the logo is.
    expect(screen.getByRole("presentation")).toHaveAttribute(
      "src",
      answer.owner.logo_url,
    );

    await userEvent.click(
      screen.getByRole("link", { name: "Show the picture" }),
    );

    expect(
      await screen.findByRole("link", { name: "Back to the widget" }),
    ).toBeInTheDocument();
    expect(document.title).toContain("Widget picture");
    expect(screen.getByRole("img", { name: "Sprocket" })).toHaveAttribute(
      "src",
      answer.picture_url,
    );

    await userEvent.click(
      screen.getByRole("link", { name: "Back to the widget" }),
    );

    expect(await screen.findByText("Quantity: 4")).toBeInTheDocument();
  });

  it("draws no logo, address or picture where the server names none", async () => {
    server.use(
      http.get(URL, () =>
        HttpResponse.json({ name: "Gear", quantity: 1, owner }),
      ),
    );

    open();

    await screen.findByRole("heading", { name: "Gear" });
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("presentation")).toBeNull();
    expect(screen.queryByRole("link", { name: "Show the picture" })).toBeNull();
  });
});
