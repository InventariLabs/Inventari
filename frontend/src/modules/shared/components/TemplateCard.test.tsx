import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TemplateCard } from "./TemplateCard";

const template = {
  id: "t-1",
  module: "purchase_orders",
  version: 1,
  created_by: null,
  source_outdated: false,
  source_modified: false,
  name: "Purchase order",
  document_type: "STANDARD",
  body_html: "<p></p>",
  is_default: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function renderCard(typeLabels: Record<string, string>) {
  render(
    <TemplateCard
      template={template}
      typeLabels={typeLabels}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
    />,
  );
}

describe("TemplateCard", () => {
  it("leaves the type out where there is only one", () => {
    renderCard({ STANDARD: "Standard" });

    expect(screen.getByText("Purchase order")).toBeInTheDocument();
    expect(screen.queryByText("Standard")).not.toBeInTheDocument();
  });

  it("names the type where there are several to tell apart", () => {
    renderCard({ STANDARD: "Standard", SHORT: "Short" });

    expect(screen.getByText("Standard")).toBeInTheDocument();
  });

  it("says in words that it does not know a type, not the stored code", () => {
    renderCard({ CHECKOUT: "Checkout", CHECKIN: "Check-in" });

    expect(screen.getByText("Unknown document type")).toBeInTheDocument();
    expect(screen.queryByText("STANDARD")).not.toBeInTheDocument();
  });
});
