import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import StockTakeProgress from "./StockTakeProgress";
import { withLanguage } from "@/test/mocks/i18n";

describe("StockTakeProgress Russian count line", () => {
  // The line has no noun after the total: a noun after "из N" changes with the
  // last digits of N (из 1 товара, из 2 товаров, из 21 товара), and the line
  // does not pass the total as a count, so no form is chosen for it.
  it.each([1, 2, 5, 21, 22])(
    "reads a total of %i without a noun",
    async (total) => {
      await withLanguage("ru", () => {
        render(
          <StockTakeProgress
            countedCount={0}
            totalCount={total}
            progress={0}
            discrepanciesCount={0}
            unsavedCount={0}
          />,
        );
        expect(screen.getByText(`0 из ${total}`)).toBeInTheDocument();
      });
    },
  );
});
