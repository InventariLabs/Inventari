import { cleanup, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { withLanguage } from "@/test/mocks/i18n";
import { StorageQrCodeField } from "./StorageQrCodeField";

function renderField(shortCode = "") {
  return render(
    <StorageQrCodeField
      shortCode={shortCode}
      onShortCodeChange={vi.fn()}
      labelShowDescription={false}
      onLabelShowDescriptionChange={vi.fn()}
      isGeneratingCode={false}
      onGenerateCode={vi.fn()}
      onQrDownload={vi.fn()}
    />,
  );
}

describe("StorageQrCodeField", () => {
  it("keeps the generate button on one line and lets the input take the rest", () => {
    renderField();

    expect(screen.getByRole("button", { name: /generate/i })).toHaveClass(
      "shrink-0",
      "whitespace-nowrap",
    );
    const input = screen.getByPlaceholderText(/LOC-001/);
    expect(input.parentElement?.parentElement).toHaveClass("min-w-0", "flex-1");
  });

  it("keeps the download button on one line too", () => {
    renderField("LOC-1");

    expect(screen.getByRole("button", { name: /download/i })).toHaveClass(
      "shrink-0",
      "whitespace-nowrap",
    );
  });

  it("shows an example placeholder that fits beside the pinned button on a phone", async () => {
    // At 390 px the input next to the generate button leaves about 117 px of
    // text room; the 14 px monospace face needs about 8.4 px per character,
    // so the placeholder stays within twelve characters in every language.
    for (const language of ["en", "pl", "de", "fr", "es", "pt"] as const) {
      await withLanguage(language, () => {
        renderField();
        expect(
          screen.getByRole("textbox").getAttribute("placeholder")!.length,
        ).toBeLessThanOrEqual(12);
        cleanup();
      });
    }
  });
});
