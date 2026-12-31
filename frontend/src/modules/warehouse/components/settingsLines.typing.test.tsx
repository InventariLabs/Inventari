/**
 * The lines typed into on the warehouse settings screen: a keystroke redraws
 * its own line and leaves the others as they were.
 */
import { forwardRef, type ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/utils";
import { PageSaveProvider } from "@/module-sdk";
import { TaxRatesSection } from "./TaxRatesSection";
import { TrackingLinksSection } from "./shipping/TrackingLinksSection";

/** The value of every input drawn, in order. */
const drawn = vi.hoisted(() => [] as string[]);

vi.mock("@/components/ui/Input", async (importOriginal) => {
  const { Input } =
    await importOriginal<typeof import("@/components/ui/Input")>();
  return {
    Input: forwardRef<HTMLInputElement, ComponentProps<typeof Input>>(
      function CountedInput(props, ref) {
        drawn.push(String(props.value));
        return <Input {...props} ref={ref} />;
      },
    ),
  };
});

const fixtures = vi.hoisted(() => ({
  rates: [
    { id: "a", name: "Standard", rate: "19.00", is_default: false },
    { id: "b", name: "Reduced", rate: "7.00", is_default: false },
    { id: "c", name: "Zero", rate: "0.00", is_default: false },
  ],
  categories: [] as Array<{ category_id: string; tax_rate_id: string }>,
  profile: {
    tracking_url_templates: {
      DHL: "https://dhl/{tracking_number}",
      UPS: "https://ups/{tracking_number}",
      GLS: "https://gls/{tracking_number}",
    },
  },
}));

vi.mock("@/modules/warehouse/hooks/useTaxRates", () => ({
  useTaxRates: () => ({ data: fixtures.rates, isError: false }),
  useCategoryTaxRates: () => ({ data: fixtures.categories, isError: false }),
  useCountryTaxRates: () => ({ data: undefined, isError: false }),
}));

vi.mock("@/modules/warehouse/hooks/useDocumentProfile", () => ({
  useDocumentProfile: () => ({ data: fixtures.profile }),
  useUpdateDocumentProfile: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("@/modules/shared/hooks/useCategories", () => ({
  useScopedCategories: () => ({ all: [], scoped: [] }),
}));

vi.mock("@/hooks/useCanWrite", () => ({ useCanManage: () => true }));

/** Types into the field holding `from`, and answers what was drawn for it. */
function type(from: string, to: string) {
  const field = screen.getByDisplayValue(from);
  drawn.length = 0;
  fireEvent.change(field, { target: { value: to } });
  return [...new Set(drawn)].sort();
}

beforeEach(() => {
  drawn.length = 0;
});

describe("typing into a line of the warehouse settings", () => {
  it("redraws that tax rate alone", () => {
    render(
      <PageSaveProvider>
        <TaxRatesSection />
      </PageSaveProvider>,
    );

    // The first keystroke also tells the page it holds unsaved work.
    expect(type("Reduced", "Reduced a")).toEqual(["7.00", "Reduced a"]);
    expect(type("Reduced a", "Reduced ab")).toEqual(["7.00", "Reduced ab"]);
    expect(type("19.00", "20")).toEqual(["20", "Standard"]);
    expect(screen.getByDisplayValue("Reduced ab")).toBeInTheDocument();
  });

  it("redraws that carrier's link alone", () => {
    render(
      <PageSaveProvider>
        <TrackingLinksSection />
      </PageSaveProvider>,
    );

    const ups = "https://ups/{tracking_number}";
    expect(type("UPS", "UPS x")).toEqual(["UPS x", ups]);
    expect(type("UPS x", "UPS xy")).toEqual(["UPS xy", ups]);
    expect(type("DHL", "DHL 2")).toEqual([
      "DHL 2",
      "https://dhl/{tracking_number}",
    ]);
    expect(screen.getByDisplayValue("UPS xy")).toBeInTheDocument();
  });
});
