import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { withLanguage } from "@/test/mocks/i18n";
import { DocumentsGettingStarted } from "./DocumentsGettingStarted";

describe("the first document", () => {
  it("names the receipt with the code this organization numbers it by", () => {
    render(
      <DocumentsGettingStarted onCreateFirst={vi.fn()} receiptLabel="PZ" />,
    );

    // The step must not say "receipt (IN)" in an organization whose receipts
    // are PZ: the reader never sees that code anywhere else.
    expect(
      screen.getByText(
        "Start with a receipt (PZ) to register incoming goods from a partner.",
      ),
    ).toBeInTheDocument();
  });

  it("falls back to the language's own code, not the raw type identifier (pl)", async () => {
    await withLanguage("pl", async () => {
      render(<DocumentsGettingStarted onCreateFirst={vi.fn()} />);

      // Polish names the receipt "Przyjęcie (PZ)" in the menu and the
      // register; the step reads the same code. The raw enum "IN" never
      // reaches a Polish reader.
      expect(
        screen.getByText(
          "Zacznij od przyjęcia (PZ), aby zarejestrować towary przychodzące od partnera.",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/\(IN\)/)).not.toBeInTheDocument();
    });
  });

  it("leaves the bracket out where the short name is the whole name (en)", () => {
    render(<DocumentsGettingStarted onCreateFirst={vi.fn()} />);

    expect(
      screen.getByText(
        "Start with a receipt to register incoming goods from a partner.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\(Receipt\)/)).not.toBeInTheDocument();
  });

  it("keeps an organization's own label in the bracket", async () => {
    await withLanguage("de", async () => {
      render(
        <DocumentsGettingStarted onCreateFirst={vi.fn()} receiptLabel="WE" />,
      );

      expect(
        screen.getByText(
          "Beginnen Sie mit einem Eingang (WE), um Wareneingänge von einem Partner zu erfassen.",
        ),
      ).toBeInTheDocument();
    });
  });
});
