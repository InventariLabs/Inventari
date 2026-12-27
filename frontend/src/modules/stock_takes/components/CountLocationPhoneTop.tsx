import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import StockTakeScanCamera from "./StockTakeScanCamera";

interface Props {
  canWrite: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  /** Whether the text typed is part of a place on the list. */
  namesAPlace: boolean;
  scanning: boolean;
  onScanningChange: (open: boolean) => void;
  onCode: (code: string) => void;
  blind: boolean;
  onBlindChange: (blind: boolean) => void;
}

/**
 * The top of the places to count on a phone: one field for the name of a
 * place and for the code on its label, joined with the camera.
 */
export function CountLocationPhoneTop({
  canWrite,
  query,
  onQueryChange,
  namesAPlace,
  scanning,
  onScanningChange,
  onCode,
  blind,
  onBlindChange,
}: Props) {
  const { t } = useTranslation("stock_takes");
  const field = (
    <Input
      className={canWrite ? "rounded-r-none" : undefined}
      aria-label={t(canWrite ? "count.searchOrLabel" : "count.searchLabel")}
      placeholder={t(
        canWrite ? "count.searchOrLabel" : "count.searchPlaceholder",
      )}
      value={query}
      onChange={(event) => onQueryChange(event.target.value)}
      onKeyDown={(event) => {
        // Enter looks a label up; the name of a place already narrows the
        // list, and asking for a label of that name would only be refused.
        const code = query.trim();
        if (event.key !== "Enter" || !canWrite || !code || namesAPlace) return;
        event.preventDefault();
        onQueryChange("");
        onCode(code);
      }}
      leftIcon={<Search size={16} />}
      autoComplete="off"
    />
  );
  return (
    <>
      <p className="text-sm text-on-secondary">
        {t(canWrite ? "count.intro" : "count.introReadOnly")}
      </p>
      {canWrite ? (
        <>
          <StockTakeScanCamera
            open={scanning}
            onOpenChange={onScanningChange}
            onCode={onCode}
            field={field}
          />
          <label className="flex min-h-touch cursor-pointer items-center gap-2 text-sm text-on-secondary">
            <Checkbox
              checked={blind}
              onChange={(event) => onBlindChange(event.target.checked)}
            />
            {t("count.blind")}
          </label>
        </>
      ) : (
        field
      )}
    </>
  );
}
