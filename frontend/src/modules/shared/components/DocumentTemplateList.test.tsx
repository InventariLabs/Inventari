import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@/test/utils";
import type { DocumentTemplate } from "@/modules/shared/lib/templates";
import { DocumentTemplateList } from "./DocumentTemplateList";

const phone = vi.hoisted(() => ({ value: true }));
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => phone.value,
}));

const template = (id: string, name: string): DocumentTemplate => ({
  id,
  name,
  document_type: "IN",
  body_html: "<p/>",
  is_default: false,
  module: "warehouse",
  version: 1,
  created_by: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: null,
  source_outdated: false,
  source_modified: false,
});

const TEMPLATES = [
  template("t-1", "Receipt note"),
  template("t-2", "Goods issue"),
];

function renderList() {
  const cardProps = {
    typeLabels: { IN: "Receipt", OUT: "Issue" },
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onExport: vi.fn(),
  };
  render(<DocumentTemplateList templates={TEMPLATES} cardProps={cardProps} />);
  return cardProps;
}

describe("DocumentTemplateList", () => {
  beforeEach(() => {
    phone.value = true;
  });

  it("searches the rows of a phone and counts what is left", async () => {
    const user = userEvent.setup();
    renderList();
    expect(screen.getByText("2 templates")).toBeInTheDocument();

    await user.type(screen.getByRole("textbox"), "ISSUE");
    expect(screen.getByRole("listitem")).toHaveTextContent("Goods issue");
    expect(screen.getByText("1 template")).toBeInTheDocument();

    await user.type(screen.getByRole("textbox"), "x");
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(screen.getByText("No results")).toBeInTheDocument();
  });

  it("exports a template from the row's menu", async () => {
    const user = userEvent.setup();
    const { onExport } = renderList();
    const row = screen.getAllByRole("listitem")[0];
    await user.click(within(row).getByRole("button", { name: /^Actions/ }));
    await user.click(screen.getByRole("button", { name: /export/i }));
    expect(onExport).toHaveBeenCalledWith(TEMPLATES[0]);
  });

  it("keeps the cards and no search on a wider screen", () => {
    phone.value = false;
    renderList();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(screen.getByText("Receipt note")).toBeInTheDocument();
  });
});
