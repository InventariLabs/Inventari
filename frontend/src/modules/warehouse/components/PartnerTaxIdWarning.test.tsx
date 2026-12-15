import { render, screen } from "@/test/utils";
import { describe, expect, it } from "vitest";
import { DocumentPartnerTaxIdWarning } from "./PartnerTaxIdWarning";

function warning(role?: "supplier" | "customer") {
  return render(
    <DocumentPartnerTaxIdWarning
      document={
        {
          partner_id: "partner-1",
          partner_snapshot: { name: "Dostawca Testowy", tax_id: null },
          partner_tax_id_warning: true,
        } as unknown as Parameters<
          typeof DocumentPartnerTaxIdWarning
        >[0]["document"]
      }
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
});
