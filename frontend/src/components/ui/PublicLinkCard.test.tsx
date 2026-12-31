import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import { queryClient } from "@/lib/queryClient";
import { server } from "@/test/mocks/server";

import { PublicLinkCard } from "./PublicLinkCard";

const ENDPOINT = "/rentals/catalogue/public-link";
const NONE = { state: "none", url: null, qr: null, private_address: false };
const OFF = { ...NONE, state: "off" };
const works = (token: string) => ({
  state: "active",
  url: `https://stock.example.org/public/shelves#${token}`,
  qr: `data:image/png;base64,${token}`,
  private_address: false,
});

/** A server with one link, which keeps what was done to it. */
function serveLink(start: object) {
  let link = start;
  const answer = (next?: object) => () => {
    if (next) link = next;
    return HttpResponse.json(link);
  };
  server.use(
    http.get(`*${ENDPOINT}`, answer()),
    http.post(`*${ENDPOINT}`, answer(works("AAAA"))),
    http.post(`*${ENDPOINT}/replace`, answer(works("BBBB"))),
    http.delete(`*${ENDPOINT}`, answer(OFF)),
  );
}

function open(canWrite = true) {
  render(
    <QueryClientProvider client={queryClient}>
      <PublicLinkCard endpoint={ENDPOINT} canWrite={canWrite} />
    </QueryClientProvider>,
  );
}

const press = async (name: string) =>
  userEvent.click(await screen.findByRole("button", { name }));

async function confirm(name: string) {
  const dialog = await screen.findByRole("alertdialog");
  const button = [...dialog.querySelectorAll("button")].find(
    (each) => each.textContent === name,
  );
  await userEvent.click(button!);
}

describe("PublicLinkCard", () => {
  beforeEach(() => {
    queryClient.clear();
  });

  it("creates a link, and shows its address and its QR code to download", async () => {
    serveLink(NONE);
    open();

    await press("Create a link");

    expect(await screen.findByText(/#AAAA$/)).toBeInTheDocument();
    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      "data:image/png;base64,AAAA",
    );
    expect(
      screen.getByRole("link", { name: "Download the QR code" }),
    ).toHaveAttribute("href", "data:image/png;base64,AAAA");
    expect(screen.queryByRole("button", { name: "Create a link" })).toBeNull();
  });

  it("replaces the link only once that was confirmed", async () => {
    serveLink(works("AAAA"));
    open();

    await press("New link");
    expect(screen.getByText(/#AAAA$/)).toBeInTheDocument();
    await confirm("New link");

    expect(await screen.findByText(/#BBBB$/)).toBeInTheDocument();
    expect(screen.queryByText(/#AAAA$/)).toBeNull();
  });

  it("takes the address away once the link is switched off, and offers a new one", async () => {
    serveLink(works("AAAA"));
    open();

    await press("Switch off");
    await confirm("Switch off");

    await waitFor(() =>
      expect(screen.queryByText(/#AAAA$/)).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("img")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Create a link" }),
    ).toBeInTheDocument();
  });

  it("copies the address", async () => {
    const user = userEvent.setup();
    serveLink(works("AAAA"));
    open();

    await user.click(await screen.findByRole("button", { name: "Copy link" }));

    expect(await navigator.clipboard.readText()).toBe(
      "https://stock.example.org/public/shelves#AAAA",
    );
  });

  it("changes nothing for an account that may only read", async () => {
    serveLink(works("AAAA"));
    open(false);

    expect(
      await screen.findByRole("button", { name: "Copy link" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("asks for a new link where the address can no longer be shown", async () => {
    serveLink({ ...works("AAAA"), url: null, qr: null });
    open();

    expect(
      await screen.findByText(/its address can no longer be shown/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "New link" }),
    ).toBeInTheDocument();
  });

  it("says when the address opens only inside the owner's network", async () => {
    serveLink({ ...works("AAAA"), private_address: true });
    open();

    expect(
      await screen.findByText(/an address in your network/),
    ).toBeInTheDocument();
  });
});
