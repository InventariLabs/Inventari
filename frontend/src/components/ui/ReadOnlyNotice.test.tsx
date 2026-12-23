import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ReadOnlyNotice } from "./ReadOnlyNotice";

const rights = vi.hoisted(() => ({
  write: false,
  manage: false,
  read: true,
}));

vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => rights.write,
  useCanManage: () => rights.manage,
}));
vi.mock("@/hooks/useHasPermission", () => ({
  useHasPermission: (key: string) =>
    key.endsWith(":read") ? rights.read : false,
}));

/**
 * The `manage` boundary is held by whoever the organization lets manage the
 * module, not only by administrators — the production cancel tooltip says "ask
 * someone who can manage production", and this notice has to name the same
 * person instead of sending the reader to an administrator.
 */
describe("ReadOnlyNotice", () => {
  afterEach(() => {
    rights.read = true;
  });

  it("sends an account without the manage right to whoever can manage", () => {
    rights.write = true;
    rights.manage = false;
    render(<ReadOnlyNotice module="maker" right="manage" />);

    expect(screen.getByRole("note")).toHaveTextContent(
      /Ask someone who can manage it in your organization/,
    );
    expect(screen.getByRole("note")).not.toHaveTextContent(/administrator/i);
  });

  it("sends the reader of an administrator's screen to an administrator", () => {
    // A screen guarded by an explicit key is that key's boundary, not the
    // module's manage right: module settings ask for admin:access.
    rights.write = true;
    rights.manage = false;
    render(
      <ReadOnlyNotice
        module="maker"
        permission="admin:access"
        right="manage"
      />,
    );

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent(/Ask an administrator of your organization/);
    expect(note).not.toHaveTextContent(/someone who can manage it/);
  });

  it("keeps the write notice for an account that cannot write", () => {
    rights.write = false;
    render(<ReadOnlyNotice module="maker" />);

    expect(screen.getByRole("note")).toHaveTextContent(
      "You can view this, not change it",
    );
  });

  it("uses the read-only words when the reader cannot write either", () => {
    rights.write = false;
    rights.manage = false;
    render(<ReadOnlyNotice module="maker" right="manage" />);

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("You can view this, not change it");
    expect(note).not.toHaveTextContent(/can use this module/i);
  });

  it("says the module cannot be read to an account without the read permission", () => {
    rights.write = false;
    rights.read = false;
    render(<ReadOnlyNotice module="items" />);

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("You cannot open this");
    expect(note).toHaveTextContent(/administrator/i);
    expect(note).not.toHaveTextContent(/can read this module/);
  });

  it("says the module cannot be read even when only the manage right is missing", () => {
    rights.manage = false;
    rights.read = false;
    render(<ReadOnlyNotice module="maker" right="manage" />);

    expect(screen.getByRole("note")).toHaveTextContent("You cannot open this");
  });

  it("renders nothing for an account that holds the right", () => {
    rights.manage = true;
    const { container } = render(
      <ReadOnlyNotice module="maker" right="manage" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("says the account cannot do this on a screen that is only a form", () => {
    rights.write = false;
    render(
      <MemoryRouter>
        <ReadOnlyNotice
          module="items"
          instead={{ to: "/inventory/items", label: "Products" }}
        />
      </MemoryRouter>,
    );

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("Your account cannot do this");
    expect(note).not.toHaveTextContent(/you can view this/i);
    expect(screen.getByRole("link", { name: "Products" })).toHaveAttribute(
      "href",
      "/inventory/items",
    );
  });

  it("offers no way to a screen the account cannot read either", () => {
    rights.write = false;
    rights.read = false;
    render(
      <MemoryRouter>
        <ReadOnlyNotice
          module="items"
          instead={{ to: "/inventory/items", label: "Products" }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("note")).toHaveTextContent("You cannot open this");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("refuses nothing to an account that may write without reading", () => {
    rights.write = true;
    rights.read = false;
    render(<ReadOnlyNotice module="sales" />);

    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("does not deny a screen another read key has opened", () => {
    rights.write = false;
    rights.read = false;
    render(
      <ReadOnlyNotice module="categories" permission="categories:write" />,
    );

    expect(screen.getByRole("note")).toHaveTextContent(
      "You can view this, not change it",
    );
  });

  it("refuses nothing to a manager of a module that has no read key", () => {
    rights.manage = true;
    rights.read = false;
    render(<ReadOnlyNotice module="order_link" right="manage" />);

    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });
});
