/**
 * The batch "Assign to Person" dialog, against both registers a holder can
 * live in.
 *
 * It searches the Partners register and the colleagues with an account, so a
 * colleague is never answered with "add records in the Partners module". It
 * carries the e-mail as well as the partner_id, so a batch-issued asset holds
 * the email "My assets" matches on, and the person holding it can see it.
 */
import { describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { fireEvent, render, screen } from "@/test/utils";
import { server } from "@/test/mocks/server";
import userEvent from "@testing-library/user-event";
import { BulkEditDialogs } from "@/modules/equipment/components/BulkEditDialogs";

const anna = {
  id: "u1",
  email: "anna@example.com",
  full_name: "Anna Nowak",
  role: "member",
};

function mockDirectories(members: object[]) {
  server.use(
    http.get("/api/v1/organizations/my/members", () =>
      HttpResponse.json({
        items: members,
        total: members.length,
        limit: 20,
        offset: 0,
      }),
    ),
    http.get("/api/v1/partners", () =>
      HttpResponse.json({ items: [], total: 0 }),
    ),
  );
}

vi.mock("@/hooks/useOrganizationTimezone", () => ({
  useOrganizationTimezone: () => "Asia/Tokyo",
}));

// The real DateInput is a popover calendar; these tests only need to say
// which day was picked.
vi.mock("@/components/ui/DateInput", () => ({
  DateInput: (props: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    error?: string;
  }) => (
    <>
      <input
        aria-label={props.label}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
      {props.error && <p>{props.error}</p>}
    </>
  ),
}));

describe("BulkEditDialogs — assign to person", () => {
  it("offers organization accounts and sends the email that connects the asset", async () => {
    mockDirectories([anna]);
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={3}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    const search = await screen.findByPlaceholderText(/search people/i);
    await user.type(search, "anna");
    await user.click(await screen.findByText("Anna Nowak"));
    await user.click(screen.getByRole("button", { name: /check out/i }));

    expect(onConfirm).toHaveBeenCalledWith("assign_to", {
      partner_id: null,
      assigned_to_name: "Anna Nowak",
      assigned_to_email: "anna@example.com",
    });
  });

  it("warns when the picked person has no email on record", async () => {
    // A partner without an address is issuable, but "My assets" matches
    // the holder by email — the batch would hand things to someone who
    // can never see them. The single checkout warns about this; the bulk
    // dialog said nothing.
    server.use(
      http.get("/api/v1/organizations/my/members", () =>
        HttpResponse.json({ items: [], total: 0, limit: 20, offset: 0 }),
      ),
      http.get("/api/v1/partners", () =>
        HttpResponse.json({
          items: [{ id: "p1", name: "Marek Cichy", email: null }],
          total: 1,
        }),
      ),
    );
    const user = userEvent.setup();
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={3}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    const search = await screen.findByPlaceholderText(/search people/i);
    await user.type(search, "marek");
    await user.click(await screen.findByText("Marek Cichy"));

    expect(screen.getByText(/no email on record/i)).toBeInTheDocument();
  });

  it("stays quiet about the address when the pick carries one", async () => {
    mockDirectories([anna]);
    const user = userEvent.setup();
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={3}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    const search = await screen.findByPlaceholderText(/search people/i);
    await user.type(search, "anna");
    await user.click(await screen.findByText("Anna Nowak"));

    expect(screen.queryByText(/no email on record/i)).not.toBeInTheDocument();
  });

  it("sends the return date as an instant inside the organization's day", async () => {
    mockDirectories([]);
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={2}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    await user.type(screen.getByLabelText(/assigned to \(name\)/i), "Jan Gość");
    fireEvent.change(screen.getByLabelText("Expected Return Date"), {
      target: { value: "2099-09-30" },
    });
    expect(
      screen.queryByText(/no return date, so they can never appear/i),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /check out/i }));

    // Noon in Tokyo.
    expect(onConfirm).toHaveBeenCalledWith("assign_to", {
      partner_id: null,
      assigned_to_name: "Jan Gość",
      assigned_to_email: null,
      expected_return_at: "2099-09-30T03:00:00.000Z",
    });
  });

  it("refuses a return date that has already passed", async () => {
    mockDirectories([]);
    const user = userEvent.setup();
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={2}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    await user.type(screen.getByLabelText(/assigned to \(name\)/i), "Jan Gość");
    expect(screen.getByRole("button", { name: /check out/i })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Expected Return Date"), {
      target: { value: "2020-01-01" },
    });

    expect(
      screen.getByText("The return date cannot be in the past."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /check out/i })).toBeDisabled();
  });

  it.each([
    ["Cancel", () => fireEvent.click(screen.getByText("Cancel"))],
    ["Escape", () => fireEvent.keyDown(document, { key: "Escape" })],
  ])("closes on %s without a further question", (_exit, leave) => {
    mockDirectories([]);
    const onCancel = vi.fn();
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={2}
        onConfirm={vi.fn()}
        onCancel={onCancel}
        isPending={false}
      />,
    );
    fireEvent.change(screen.getByLabelText(/assigned to \(name\)/i), {
      target: { value: "Jan Gość" },
    });
    fireEvent.change(screen.getByLabelText("Expected Return Date"), {
      target: { value: "2099-09-30" },
    });

    leave();

    expect(onCancel).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("says that a batch without a return date is never overdue", async () => {
    mockDirectories([anna]);
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={3}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    expect(
      await screen.findByText(/no return date, so they can never appear/i),
    ).toBeInTheDocument();
  });

  it("stays on an empty directory instead of sending a bare partner id", async () => {
    mockDirectories([]);
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={3}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    const search = await screen.findByPlaceholderText(/search people/i);
    await user.type(search, "nobody");

    // Nothing picked → nothing applied: an unpicked choice never sends ""
    // to everyone.
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /check out/i })).toBeDisabled();
  });

  it("applies a typed name, as the single check-out does", async () => {
    mockDirectories([]);
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={2}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    await user.type(screen.getByLabelText(/assigned to \(name\)/i), "Jan Gość");
    await user.click(screen.getByRole("button", { name: /check out/i }));

    expect(onConfirm).toHaveBeenCalledWith("assign_to", {
      partner_id: null,
      assigned_to_name: "Jan Gość",
      assigned_to_email: null,
    });
  });

  it("closes the suggestions when focus leaves the person field", async () => {
    mockDirectories([anna]);
    const user = userEvent.setup();
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={2}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    await user.click(await screen.findByPlaceholderText(/search people/i));
    expect(await screen.findByText("Anna Nowak")).toBeInTheDocument();

    await user.click(screen.getByLabelText(/assigned to \(name\)/i));
    expect(screen.queryByText("Anna Nowak")).not.toBeInTheDocument();
  });

  it("opens with the suggestions closed, so the name field is in reach", async () => {
    mockDirectories([anna]);
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={2}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    // The dialog holds the focus itself, not the field that opens a list.
    expect(await screen.findByRole("dialog")).toHaveFocus();
  });

  it("labels its submit as the single check-out does", async () => {
    mockDirectories([]);
    render(
      <BulkEditDialogs
        action="assign_to"
        selectedCount={2}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Check Out" }),
    ).toBeInTheDocument();
  });

  it("applies no status until one is picked", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <BulkEditDialogs
        action="change_status"
        selectedCount={2}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    const apply = screen.getByRole("button", { name: "Apply" });
    expect(apply).toBeDisabled();
    const status = screen.getByRole("combobox", { name: "New Status" });
    expect(status).not.toHaveTextContent("Available");

    await user.click(status);
    await user.click(screen.getByRole("option", { name: "Available" }));
    await user.click(apply);

    expect(onConfirm).toHaveBeenCalledWith("change_status", {
      status: "AVAILABLE",
    });
  });

  it("keeps the generic apply label for the other batch edits", () => {
    render(
      <BulkEditDialogs
        action="change_status"
        selectedCount={2}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        isPending={false}
      />,
    );

    expect(screen.getByRole("button", { name: "Apply" })).toBeInTheDocument();
  });
});
