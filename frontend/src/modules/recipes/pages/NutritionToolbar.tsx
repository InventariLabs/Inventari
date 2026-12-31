import { Download, Plus, Upload } from "lucide-react";
import type { Ref } from "react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { cn } from "@/lib/utils";

interface NutritionToolbarProps {
  q: string;
  onSearch: (value: string) => void;
  onToggleAdd: () => void;
  onImport: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onExport: () => void;
  /** Lets an empty state open the import dialog with the toolbar's input,
   * having none of its own. */
  importInputRef?: Ref<HTMLInputElement>;
  /**
   * Whether the account may change the dictionary. False leaves only the
   * export, which is a read.
   */
  canWrite: boolean;
  /**
   * False while the table has not been read: "Export CSV" means "save what I am
   * looking at".
   */
  canExport: boolean;
  /**
   * Why the export is unavailable when it is not still loading: an empty
   * dictionary. Shows as the disabled button's tooltip.
   */
  exportHint?: string;
  t: (key: string) => string;
}

export function NutritionToolbar({
  q,
  onSearch,
  onToggleAdd,
  onImport,
  onExport,
  canWrite,
  canExport,
  exportHint,
  importInputRef,
  t,
}: NutritionToolbarProps) {
  return (
    <ListControlBar
      search={{
        value: q,
        onChange: onSearch,
        placeholder: t("recipes:ingredient_defaults.search_placeholder"),
      }}
      primaryAction={
        <>
          {canWrite && (
            <>
              <Button variant="outline" onClick={onToggleAdd} className="gap-1">
                <Plus size={16} />
                {t("recipes:ingredient_defaults.add")}
              </Button>
              {/* A file input behind a label, boxed as the outline button
                  beside it so that both are one height on a phone. */}
              <label
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "inline-flex gap-1 cursor-pointer relative has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                )}
              >
                <Upload size={15} />
                {t("recipes:ingredient_defaults.import")}
                <input
                  ref={importInputRef}
                  type="file"
                  accept=".json,.csv"
                  className="sr-only"
                  onChange={onImport}
                />
              </label>
            </>
          )}
          <Button
            variant="outline"
            onClick={onExport}
            disabled={!canExport}
            title={exportHint}
            className="gap-1"
          >
            <Download size={16} />
            {t("recipes:ingredient_defaults.export")}
          </Button>
        </>
      }
    />
  );
}
