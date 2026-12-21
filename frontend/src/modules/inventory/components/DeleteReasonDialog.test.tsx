/**
 * The delete confirmation says each thing once, and the title and the toast
 * name what is deleted the same way.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders } from "axios";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/items.json";
import { DeleteReasonDialog } from "./DeleteReasonDialog";

describe("DeleteReasonDialog", () => {
  it("does not repeat its title in its body", () => {
    render(
      <DeleteReasonDialog
        open
        itemName="Rack 42U"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    const title = screen.getByText(en.actions.confirmDelete);
    const body = screen.getByText(en.messages.deleteGoesToArchive);
    expect(title.textContent).not.toBe(body.textContent);
  });

  it("does not call a reversible operation irreversible", () => {
    // The body does not open with "This cannot be undone", and it names the
    // archive it lands in, where a
    // Restore button gives the product back with everything.
    render(
      <DeleteReasonDialog
        open
        itemName="Rack 42U"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    const body = screen.getByText(en.messages.deleteGoesToArchive);
    expect(body.textContent).toMatch(/archive/i);
    expect(body.textContent).not.toMatch(/^this cannot be undone/i);
  });

  it("uses one noun for the thing it deletes", () => {
    // "product" in the title, "item" in the toast right after it, "record" in
    // the body: three words for one row.
    for (const sentence of [
      en.actions.confirmDelete,
      en.messages.deleteGoesToArchive,
      en.messages.itemDeleted,
      en.deleteItem,
    ]) {
      expect(sentence).not.toMatch(/\bitems?\b/i);
      expect(sentence).not.toMatch(/\brecords?\b/i);
    }
  });

  it("asks to dispose of an asset, in the asset's words, for equipment", () => {
    render(
      <DeleteReasonDialog
        open
        itemName="Rack 42U"
        isEquipment
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText(en.actions.confirmDispose)).toBeInTheDocument();
    expect(
      screen.getByText(en.messages.disposeGoesToArchive),
    ).toBeInTheDocument();
    expect(screen.getByText(en.disposalReason)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: en.actions.dispose }),
    ).toBeInTheDocument();
    expect(screen.queryByText(en.actions.confirmDelete)).toBeNull();
    expect(screen.queryByText(en.actions.delete)).toBeNull();
    for (const sentence of [
      en.actions.confirmDispose,
      en.messages.disposeGoesToArchive,
      en.disposalReason,
      en.actions.dispose,
    ]) {
      expect(sentence).not.toMatch(/\bproducts?\b/i);
      expect(sentence).not.toMatch(/\bitems?\b/i);
    }
  });

  it.each([
    ["EQUIPMENT_ASSIGNED", 1],
    ["SOMETHING_ELSE", 0],
  ])("leads to the asset's page after a %s refusal", async (code, links) => {
    const refusal = new AxiosError("refused", "ERR_BAD_REQUEST");
    refusal.response = {
      status: 409,
      statusText: "",
      headers: {},
      config: { headers: new AxiosHeaders() },
      data: { detail: { code, message: "Refused." } },
    };
    const onConfirm = vi.fn(() => Promise.reject(refusal));
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <DeleteReasonDialog
          open
          itemId="asset-1"
          itemName="Drill"
          onConfirm={onConfirm}
          onCancel={vi.fn()}
        />
      </MemoryRouter>,
    );

    await user.selectOptions(screen.getByRole("combobox"), "DAMAGED");
    await user.click(screen.getByRole("button", { name: en.actions.delete }));
    await screen.findByRole("alert");

    const found = screen.queryAllByRole("link", {
      name: en.actions.openAssetPage,
    });
    expect(found).toHaveLength(links);
    found.forEach((link) =>
      expect(link).toHaveAttribute("href", "/equipment/asset-1"),
    );
  });
});
