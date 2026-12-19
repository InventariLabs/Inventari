import { render, screen } from "@/test/utils";
import { describe, expect, it } from "vitest";
import { warehouseDocument } from "@/test/factories/documents";
import { DocumentPartnerTaxIdWarning } from "./PartnerTaxIdWarning";

function warning(role?: "supplier" | "customer") {
  return render(
    <DocumentPartnerTaxIdWarning
      document={warehouseDocument({
        partner_id: "partner-1",
        partner_snapshot: { name: "Dostawca Testowy", tax_id: null },
        partner_tax_id_warning: true,
      })}
      role={role}
    />,
  );
}

describe("DocumentPartnerTaxIdWarning", () => {
  it("names a supplier when the screen knows the role", () => {
    warning("supplier");

    expect(screen.getByRole("status")).toHaveTextContent(
      "Supplier Dostawca Testowy has no tax ID",
    );
    expect(
      screen.getByRole("link", { name: "Open the supplier" }),
    ).toHaveAttribute("href", "/partners?edit=partner-1");
  });

  it("names a customer when the screen knows the role", () => {
    warning("customer");

    expect(screen.getByRole("status")).toHaveTextContent(
      "Customer Dostawca Testowy has no tax ID",
    );
    expect(
      screen.getByRole("link", { name: "Open the customer" }),
    ).toHaveAttribute("href", "/partners?edit=partner-1");
  });

  it("uses the generic partner word when the role is unknown", () => {
    warning();

    expect(screen.getByRole("status")).toHaveTextContent(
      "Dostawca Testowy has no tax ID",
    );
    expect(
      screen.getByRole("link", { name: "Open the partner" }),
    ).toHaveAttribute("href", "/partners?edit=partner-1");
  });

  it("does not offer to confirm a document that is already completed", () => {
    render(
      <DocumentPartnerTaxIdWarning
        document={warehouseDocument({
          status: "COMPLETED",
          partner_id: "partner-1",
          partner_snapshot: { name: "Dostawca Testowy", tax_id: null },
          partner_tax_id_warning: true,
        })}
        role="supplier"
      />,
    );

    const note = screen.getByRole("status");
    expect(note).toHaveTextContent("Dostawca Testowy has no tax ID");
    expect(note).not.toHaveTextContent(/confirm/i);
  });
});
