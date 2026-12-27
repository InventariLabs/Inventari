import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  defineFileSource,
  type FileSource,
} from "@/components/import/ImportWizardSheet";
import type { ItemImportOutcome } from "@/components/import/types";
import { itemsApi, type GrocyFileAnalysis } from "@/lib/api/items";
import { useImportGrocy } from "@/modules/inventory/hooks/useItemMutations";
import type { CategoryDTO } from "@/types";
import { GrocyFileReview } from "./GrocyFileReview";
import { grocyCategoryMatches } from "./grocyCategoryMatches";

/**
 * The products import's second source: Grocy's database file, `grocy.db`, since Grocy
 * writes no export. It is reviewed instead of mapping columns, and the move sends the
 * Grocy groups recognised here as existing categories, by their shown names. `active`
 * says the last file read was Grocy's, so the summary words skips as an earlier move's;
 * `forget` runs when a sheet is read instead.
 */
export function useGrocySource(categories: CategoryDTO[] | undefined): {
  source: FileSource<ItemImportOutcome>;
  active: boolean;
  forget: () => void;
} {
  const { t } = useTranslation(["items"]);
  const importGrocy = useImportGrocy();
  const [analysis, setAnalysis] = useState<GrocyFileAnalysis | null>(null);
  const categoryMatches = useMemo(
    () => grocyCategoryMatches(analysis?.new_categories ?? [], categories, t),
    [analysis, categories, t],
  );
  return {
    active: analysis !== null,
    forget: () => setAnalysis(null),
    source: defineFileSource({
      label: t("items:import.grocy"),
      hint: t("items:import.grocyHint"),
      note: t("items:import.grocyMove.pickBody"),
      accept: ".db,.sqlite,.sqlite3",
      read: async (file) => setAnalysis(await itemsApi.analyzeGrocy(file)),
      review: (file) =>
        analysis && (
          <GrocyFileReview
            fileName={file.name}
            analysis={analysis}
            categoryMatches={categoryMatches}
          />
        ),
      runLabel: t("items:import.grocyMove.move"),
      run: (file, onProgress) =>
        importGrocy.mutateAsync({ file, categoryMatches, onProgress }),
    }),
  };
}
