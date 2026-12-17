import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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
});
