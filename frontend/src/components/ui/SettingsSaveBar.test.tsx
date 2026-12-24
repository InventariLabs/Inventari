import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsSaveBar } from "@/components/ui/SettingsSaveBar";

vi.mock("@/hooks/useFormGuard", () => ({ useFormGuard: vi.fn() }));
vi.mock("@/hooks/usePageSave", () => ({
  usePageSave: () => ({ dirty: true, saving: false, saveAll: vi.fn() }),
}));

describe("SettingsSaveBar", () => {
  it("is a landmark a screen reader can name", () => {
    render(
      <SettingsSaveBar
        guardLabel="Workspace"
        failureMessage="Not saved"
        successMessage="Saved"
      />,
    );
    expect(
      screen.getByRole("region", { name: "Save the changes on this page" }),
    ).toBeInTheDocument();
  });
});
