import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { AssetConfirmDialogs } from "./AssetConfirmDialogs";

const props = {
  selectedCount: 1,
  showBulkRetireConfirm: false,
  showBulkArchiveConfirm: false,
  showBulkPurgeConfirm: false,
  targets: { restore: null, purge: null },
  onBulkRetire: vi.fn(),
  onBulkArchive: vi.fn(),
  onBulkPurge: vi.fn(),
  onRestore: vi.fn(),
  onSinglePurge: vi.fn(),
  onCancelBulkRetire: vi.fn(),
  onCancelBulkArchive: vi.fn(),
  onCancelBulkPurge: vi.fn(),
  onCancelRestore: vi.fn(),
  onCancelPurge: vi.fn(),
};

describe("AssetConfirmDialogs with one asset selected", () => {
  it.each([
    ["showBulkRetireConfirm", "The asset will be marked as retired"],
    ["showBulkArchiveConfirm", "The asset will be moved to the archive"],
  ])("speaks of one asset in the body (%s)", (flag, body) => {
    render(<AssetConfirmDialogs {...props} {...{ [flag]: true }} />);

    expect(screen.getByRole("alertdialog")).toHaveTextContent(body);
  });
});
