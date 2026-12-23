/**
 * A person, a return date or a place filled in for a whole batch is work:
 * every exit asks before dropping it, and so does leaving the screen.
 */
import { waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { fireEvent, render, screen } from "@/test/utils";
import { useFormGuardStore } from "@/store/formGuardStore";
import { BulkEditDialogs } from "./BulkEditDialogs";

vi.mock("@/hooks/useOrganizationTimezone", () => ({
  useOrganizationTimezone: () => "Europe/Warsaw",
}));

function open() {
  server.use(
    http.get("/api/v1/organizations/my/members", () =>
      HttpResponse.json(onePage([])),
    ),
    http.get("/api/v1/partners", () => HttpResponse.json(onePage([]))),
  );
  const onCancel = vi.fn();
  render(
    <BulkEditDialogs
      action="assign_to"
      selectedCount={3}
      onConfirm={vi.fn()}
      onCancel={onCancel}
      isPending={false}
    />,
  );
  return onCancel;
}

function typeName() {
  fireEvent.change(screen.getByRole("textbox", { name: /assigned to/i }), {
    target: { value: "Jan Kowalski" },
  });
}

describe("BulkEditDialogs — leaving with something filled in", () => {
  it("closes at once while nothing is filled in", async () => {
    const onCancel = open();

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => expect(onCancel).toHaveBeenCalledOnce());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
  });

  it("asks before Escape drops a typed name, and closes on Discard", async () => {
    const onCancel = open();
    typeName();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("asks on Cancel, and reports the typed name to the navigation gate", async () => {
    const onCancel = open();
    typeName();

    expect(useFormGuardStore.getState().dirtyForm).toMatch(/assign 3 assets/i);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
  });
});
