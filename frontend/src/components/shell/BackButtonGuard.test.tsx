import { useState } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useNavigate,
} from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/Dialog";
import { DiscardDraftDialog } from "@/components/ui/DiscardDraftDialog";
import { Sheet } from "@/components/ui/Sheet";
import { useDiscardGuard } from "@/hooks/useDiscardGuard";
import { useFormGuard } from "@/hooks/useFormGuard";
import { markOwnPops } from "@/lib/ownPops";
import { BackButtonGuard } from "./BackButtonGuard";

function PlainSheet({ name, search }: { name: string; search?: boolean }) {
  const [open, setOpen] = useState(false);
  const [nested, setNested] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open {name}</button>
      <Sheet open={open} onClose={() => setOpen(false)} aria-label={name}>
        <input aria-label={`${name} text`} data-search-field={search} />
        <button onClick={() => setNested(true)}>Open nested</button>
        <Sheet open={nested} onClose={() => setNested(false)} aria-label="Top">
          <input aria-label="Top text" />
        </Sheet>
      </Sheet>
    </>
  );
}

function AskingSheet() {
  const [open, setOpen] = useState(true);
  const [text, setText] = useState("");
  const { requestClose, dialogProps } = useDiscardGuard(
    open && text !== "",
    () => setOpen(false),
    "Asking form",
  );
  return (
    <>
      <Sheet open={open} onClose={requestClose} aria-label="Asking">
        <input
          aria-label="Asking text"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </Sheet>
      <DiscardDraftDialog {...dialogProps} />
    </>
  );
}

function RadixForm() {
  const [open, setOpen] = useState(true);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Radix</DialogTitle>
        <input aria-label="Radix text" />
      </DialogContent>
    </Dialog>
  );
}

function PageForm() {
  const [text, setText] = useState("");
  useFormGuard(text !== "", "Page form");
  return (
    <input
      aria-label="Page text"
      value={text}
      onChange={(e) => setText(e.target.value)}
    />
  );
}

function OwnBack() {
  const navigate = useNavigate();
  return (
    <Sheet open onClose={() => {}} aria-label="Own">
      <button onClick={() => navigate(-1)}>Go back</button>
    </Sheet>
  );
}

function setup(page: React.ReactNode) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <>
            <BackButtonGuard />
            <Outlet />
          </>
        ),
        children: [
          { path: "before", element: <p>Screen before</p> },
          { path: "page", element: page },
        ],
      },
    ],
    { initialEntries: ["/before", "/page"], initialIndex: 1 },
  );
  // Unwrapped, this is the browser's button; wrapped, the application's own.
  const pressBack = router.navigate.bind(router);
  render(<RouterProvider router={markOwnPops(router)} />);
  const user = userEvent.setup();
  const back = () =>
    act(async () => {
      // The browser's history says which entry is current.
      window.history.replaceState({ key: router.state.location.key }, "");
      await pressBack(-1);
    });
  const path = () => router.state.location.pathname;
  return { user, back, path, pressBack, router };
}

const sheet = (name: string) => screen.queryByRole("dialog", { name });
const question = () => screen.queryByRole("alertdialog");

describe("BackButtonGuard", () => {
  afterEach(() => window.history.replaceState(null, ""));

  it("goes back when nothing is open and nothing is unsaved", async () => {
    const { back, path } = setup(<p>Page</p>);
    await back();
    expect(path()).toBe("/before");
  });

  it("closes one sheet per press and stays on the page", async () => {
    const { user, back, path } = setup(<PlainSheet name="Filters" />);
    await user.click(screen.getByRole("button", { name: "Open Filters" }));
    await user.click(screen.getByRole("button", { name: "Open nested" }));

    await back();
    expect(sheet("Top")).toBeNull();
    expect(sheet("Filters")).not.toBeNull();

    await back();
    expect(sheet("Filters")).toBeNull();
    expect(path()).toBe("/page");
  });

  it("asks before it drops text typed into a sheet with no question", async () => {
    const { user, back, path } = setup(<PlainSheet name="Partner" />);
    await user.click(screen.getByRole("button", { name: "Open Partner" }));
    await user.type(screen.getByLabelText("Partner text"), "Bakery");

    await back();
    expect(question()).not.toBeNull();
    await user.click(screen.getByRole("button", { name: /cancel|keep/i }));
    expect(screen.getByLabelText("Partner text")).toHaveValue("Bakery");

    await back();
    await user.click(
      screen.getAllByRole("button", { name: /discard/i }).at(-1)!,
    );
    await waitFor(() => expect(sheet("Partner")).toBeNull());
    expect(path()).toBe("/page");
  });

  it("closes without asking when only a search was typed", async () => {
    const { user, back, path } = setup(<PlainSheet name="Picker" search />);
    await user.click(screen.getByRole("button", { name: "Open Picker" }));
    await user.type(screen.getByLabelText("Picker text"), "flour");

    await back();
    expect(question()).toBeNull();
    expect(sheet("Picker")).toBeNull();
    expect(path()).toBe("/page");
  });

  it("leaves the question to a form that asks, and a second press keeps it", async () => {
    const { user, back, path } = setup(<AskingSheet />);
    await user.type(screen.getByLabelText("Asking text"), "Bakery");

    await back();
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    await back();
    expect(question()).toBeNull();
    expect(screen.getByLabelText("Asking text")).toHaveValue("Bakery");
    expect(path()).toBe("/page");
  });

  it("closes a dialog", async () => {
    const { back, path } = setup(<RadixForm />);
    await back();
    expect(sheet("Radix")).toBeNull();
    expect(path()).toBe("/page");
  });

  it("asks before leaving a page that holds unsaved work", async () => {
    const { user, back, path } = setup(<PageForm />);
    await user.type(screen.getByLabelText("Page text"), "Bakery");

    await back();
    expect(path()).toBe("/page");
    expect(question()).not.toBeNull();
    await user.click(screen.getByRole("button", { name: /leave/i }));
    await waitFor(() => expect(path()).toBe("/before"));
  });

  it("lets the application go back by itself with a sheet open", async () => {
    const { user, path } = setup(<OwnBack />);
    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(path()).toBe("/before");
  });

  it("waits until the browser is on the page again before it closes", async () => {
    const { user, path, pressBack } = setup(<PlainSheet name="Filters" />);
    await user.click(screen.getByRole("button", { name: "Open Filters" }));
    window.history.replaceState({ key: "the-entry-before" }, "");

    await act(async () => {
      await pressBack(-1);
    });
    expect(sheet("Filters")).not.toBeNull();

    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(sheet("Filters")).toBeNull();
    expect(path()).toBe("/page");
  });
});
