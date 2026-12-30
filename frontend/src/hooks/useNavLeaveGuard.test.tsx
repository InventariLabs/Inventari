import { act, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import {
  MemoryRouter,
  Routes,
  Route,
  Link,
  useLocation,
} from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { useNavLeaveGuard } from "./useNavLeaveGuard";
import { useFormGuard } from "./useFormGuard";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useFormGuardStore } from "@/store/formGuardStore";

/**
 * The gate between a dirty form and the navigation that would throw it away.
 * The browser's back button stays outside this gate — react-router's blocker
 * needs a data router this app does not mount.
 */
function NavProbe() {
  const { guardClick, confirmDialogProps } = useNavLeaveGuard();
  const location = useLocation();
  return (
    <div onClickCapture={guardClick}>
      <Link to="/other">Other page</Link>
      <Link to="/here">Current page</Link>
      <Link to="/here#people">Section of this page</Link>
      <span data-testid="path">{location.pathname}</span>
      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}

function renderProbe() {
  return render(
    <MemoryRouter initialEntries={["/here"]}>
      <Routes>
        <Route path="*" element={<NavProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("useNavLeaveGuard", () => {
  beforeEach(() => {
    useFormGuardStore.getState().setDirtyForm(null);
  });

  it("lets a link through when no form is dirty", async () => {
    const user = userEvent.setup();
    renderProbe();

    await user.click(screen.getByText("Other page"));

    expect(screen.getByTestId("path")).toHaveTextContent("/other");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks before a link leaves a dirty form behind", async () => {
    const user = userEvent.setup();
    useFormGuardStore.getState().setDirtyForm("The asset form");
    renderProbe();

    await user.click(screen.getByText("Other page"));

    // The click is stopped before the router sees it; the reader is asked.
    expect(screen.getByTestId("path")).toHaveTextContent("/here");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(
      screen.getByText(
        "The asset form: you have unsaved changes. Leave anyway?",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Leave anyway" }));

    // Confirmation resolves a promise; navigation can commit after the click.
    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent("/other"),
    );
  });

  it("keeps the reader on the form when they decline", async () => {
    const user = userEvent.setup();
    useFormGuardStore.getState().setDirtyForm("The asset form");
    renderProbe();

    await user.click(screen.getByText("Other page"));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByTestId("path")).toHaveTextContent("/here");
  });

  it("does not ask for a link to the page the reader is already on", async () => {
    const user = userEvent.setup();
    useFormGuardStore.getState().setDirtyForm("The asset form");
    renderProbe();

    await user.click(screen.getByText("Current page"));

    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(screen.getByTestId("path")).toHaveTextContent("/here");
  });

  it("does not ask for a link to a section of the page the reader is on", async () => {
    const user = userEvent.setup();
    useFormGuardStore.getState().setDirtyForm("The asset form");
    renderProbe();

    await user.click(screen.getByText("Section of this page"));

    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  describe("a form with a save on its way", () => {
    let answer: (unsaved: boolean) => void = () => {};
    let asked = 0;

    beforeEach(() => {
      asked = 0;
      const answered = new Promise<boolean>((resolve) => {
        answer = resolve;
      });
      useFormGuardStore.getState().setDirtyForm("Count", () => {
        asked += 1;
        return answered;
      });
    });

    it("takes the last exit asked for, once", async () => {
      const user = userEvent.setup();
      renderProbe();

      await user.click(screen.getByText("Current page"));
      await user.click(screen.getByText("Other page"));
      await user.click(screen.getByText("Other page"));
      await act(async () => answer(false));

      expect(asked).toBe(1);
      expect(screen.getByTestId("path")).toHaveTextContent("/other");
    });

    it("drops the exit of a reader who left some other way", async () => {
      const user = userEvent.setup();
      renderProbe();

      await user.click(screen.getByText("Other page"));
      // The suite's `window.location` is a plain object: history does not move it.
      Object.assign(window.location, { href: "http://localhost:3000/away" });
      await act(async () => answer(false));

      expect(screen.getByTestId("path")).toHaveTextContent("/here");
    });
  });
});

/** A page or a sheet that registers itself, as every guarded form does. */
function GuardedForm({ name, dirty }: { name: string; dirty: boolean }) {
  useFormGuard(dirty, name);
  return null;
}

/** The navigation beside whatever forms are on screen. */
function Screen({ children }: { children?: ReactNode }) {
  return (
    <MemoryRouter initialEntries={["/here"]}>
      <Routes>
        <Route path="*" element={<NavProbe />} />
      </Routes>
      {children}
    </MemoryRouter>
  );
}

describe("useNavLeaveGuard — a sheet over a page", () => {
  const question = (form: string) =>
    `${form}: you have unsaved changes. Leave anyway?`;

  it("still asks for the page after a clean sheet opened and closed over it", async () => {
    const user = userEvent.setup();
    // The page keeps its place in the tree, so it is not mounted anew.
    const withSheet = (open: boolean) => (
      <Screen>
        <GuardedForm name="The page" dirty />
        {open && <GuardedForm name="The sheet" dirty={false} />}
      </Screen>
    );
    const { rerender } = render(withSheet(false));

    rerender(withSheet(true));
    rerender(withSheet(false));
    await user.click(screen.getByText("Other page"));

    expect(screen.getByText(question("The page"))).toBeInTheDocument();
    expect(screen.getByTestId("path")).toHaveTextContent("/here");
  });

  it("asks once for a filled sheet, and not after it is saved or discarded", async () => {
    const user = userEvent.setup();
    const page = <GuardedForm name="The page" dirty={false} />;
    const sheet = <GuardedForm name="The sheet" dirty />;
    const { rerender } = render(
      <Screen>
        {page}
        {sheet}
      </Screen>,
    );
    // A part of the page that arrives late is clean and takes nothing away.
    rerender(
      <Screen>
        {page}
        {sheet}
        <GuardedForm name="A late section" dirty={false} />
      </Screen>,
    );

    await user.click(screen.getByText("Other page"));
    expect(screen.getAllByText(question("The sheet"))).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();

    rerender(
      <Screen>
        {page}
        {null}
      </Screen>,
    );
    await user.click(screen.getByText("Other page"));

    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(screen.getByTestId("path")).toHaveTextContent("/other");
  });

  it("keeps the warning for one filled form when the other is saved", async () => {
    const user = userEvent.setup();
    const forms = (sheetDirty: boolean) => (
      <Screen>
        <GuardedForm name="The page" dirty />
        <GuardedForm name="The sheet" dirty={sheetDirty} />
      </Screen>
    );
    const { rerender } = render(forms(true));

    rerender(forms(false));
    await user.click(screen.getByText("Other page"));

    expect(screen.getByText(question("The page"))).toBeInTheDocument();
    expect(screen.getByTestId("path")).toHaveTextContent("/here");
  });
});
