import { describe, expect, it, vi } from "vitest";
import { mockPhoneViewport } from "@/test/viewport";
import { render, screen, within } from "@/test/utils";
import userEvent from "@testing-library/user-event";
import { PartnerList } from "./PartnerList";
import type { Partner } from "@/types";

const partner: Partner = {
  id: "p-1",
  organization_id: "org-1",
  name: "Acme Foods",
  type: "SUPPLIER",
  tax_id: "PL123",
  is_consumer: false,
  email: "a@acme.test",
  phone: null,
  contact_person: "Ann",
  is_active: true,
  created_by: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  document_count: 4,
  total_amount: "120.5",
  turnover_currency: "EUR",
  last_activity_at: null,
  purchase_order_count: 2,
};

const handlers = {
  canWrite: true,
  onOpen: vi.fn(),
  onEdit: vi.fn(),
  onToggleActive: vi.fn(),
};

describe("PartnerList", () => {
  it("is a table with a header over every column", () => {
    render(<PartnerList partners={[partner]} {...handlers} />);

    expect(
      screen.getAllByRole("columnheader").map((th) => th.textContent),
    ).toEqual([
      "Name",
      "Type",
      "Tax ID",
      "Contact",
      "Documents",
      "Turnover",
      "Activity",
      "Actions",
    ]);
    const row = screen.getAllByRole("row")[1];
    expect(within(row).getByText("Acme Foods")).toBeInTheDocument();
    expect(within(row).getByText("PL123")).toBeInTheDocument();
    expect(within(row).getByText("a@acme.test")).toBeInTheDocument();
  });

  it("says at the turnover heading what the amount counts, on request", async () => {
    const user = userEvent.setup();
    render(<PartnerList partners={[partner]} {...handlers} />);
    const sentence = "Turnover on warehouse documents, all time";
    expect(screen.queryByText(sentence)).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "What does Turnover mean?" }),
    );

    expect(screen.getByText(sentence)).toBeInTheDocument();
  });

  it("shows no turnover for a partner whose documents carry no value", () => {
    const valueless: Partner = {
      ...partner,
      total_amount: "0",
      turnover_currency: null,
    };
    render(<PartnerList partners={[valueless]} {...handlers} />);

    const row = screen.getAllByRole("row")[1];
    expect(within(row).queryByText(/0\.00/)).not.toBeInTheDocument();
    // Name, Type, Tax ID, Contact, Documents, Turnover — the sixth cell.
    expect(within(row).getAllByRole("cell")[5]).toHaveTextContent("—");
  });

  it("keeps Deactivate apart from Edit and in the danger colour", () => {
    const { container } = render(
      <PartnerList partners={[partner]} {...handlers} />,
    );
    expect(container.querySelector('[aria-hidden="true"].w-px')).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Deactivate" }).className,
    ).toContain("text-on-danger");
  });

  it("opens the partner from its row but not from an action", async () => {
    const onOpen = vi.fn();
    const onEdit = vi.fn();
    render(
      <PartnerList
        partners={[partner]}
        {...handlers}
        onOpen={onOpen}
        onEdit={onEdit}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledWith(partner);
    expect(onOpen).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("Acme Foods"));
    expect(onOpen).toHaveBeenCalledWith(partner);
  });

  it("opens the partner with Tab and Enter alone", async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<PartnerList partners={[partner]} {...handlers} onOpen={onOpen} />);

    // The "?" of the turnover heading comes first.
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "Acme Foods" })).toHaveFocus();
    await user.keyboard("{Enter}");

    expect(onOpen).toHaveBeenCalledExactlyOnceWith(partner);
  });
});

describe("PartnerList on a phone", () => {
  it("is rows that open the partner, with no table and no buttons of their own", async () => {
    mockPhoneViewport();
    const onOpen = vi.fn();
    render(<PartnerList partners={[partner]} {...handlers} onOpen={onOpen} />);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const row = screen.getByRole("listitem");
    expect(row).toHaveTextContent("Supplier · a@acme.test");
    expect(row).toHaveTextContent("120.50");
    // The amount is named: alone it reads as money owed.
    expect(row).toHaveTextContent("Turnover · 4 documents");
    await userEvent.click(within(row).getByRole("button"));
    expect(onOpen).toHaveBeenCalledWith(partner);
  });

  it("leaves out what a partner without documents does not have", () => {
    mockPhoneViewport();
    render(
      <PartnerList
        partners={[
          {
            ...partner,
            email: null,
            document_count: 0,
            total_amount: "0",
            turnover_currency: null,
          },
        ]}
        {...handlers}
      />,
    );
    expect(screen.getByRole("listitem").textContent).toBe("Acme FoodsSupplier");
  });

  it("names no turnover where there is no amount", () => {
    mockPhoneViewport();
    render(
      <PartnerList
        partners={[{ ...partner, total_amount: "0", turnover_currency: null }]}
        {...handlers}
      />,
    );
    const row = screen.getByRole("listitem");
    expect(row).toHaveTextContent("4 documents");
    expect(row).not.toHaveTextContent("Turnover");
  });

  it("says that a partner is inactive", () => {
    mockPhoneViewport();
    render(
      <PartnerList
        partners={[{ ...partner, is_active: false }]}
        {...handlers}
      />,
    );
    expect(screen.getByRole("listitem")).toHaveTextContent("Inactive");
  });
});
