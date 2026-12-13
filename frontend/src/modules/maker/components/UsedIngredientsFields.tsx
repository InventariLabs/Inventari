import { useTranslation } from "react-i18next";
import { Checkbox } from "@/module-sdk";
import { Input } from "@/components/ui/Input";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { decimalForInput } from "@/utils/formatters";
import type { UsedIngredients } from "@/modules/maker/hooks/useUsedIngredients";
import { parseUsed, type UsedRow } from "@/modules/maker/lib/usedIngredients";

interface UsedIngredientsFieldsProps {
  used: UsedIngredients;
  /** A run in progress: the fields start at what its start took. */
  finishing?: boolean;
  /** The dialog places the tick itself, as `UsedConfirmation`. */
  confirmationElsewhere?: boolean;
}

/**
 * "Ingredients used" in a dialog that closes a run: one field per ingredient,
 * filled in with what the run takes, a small amount in grams or millilitres.
 * What is typed is what leaves stock. A changed field says by how much; a recipe that
 * warns lists every change before the run closes and asks for a tick; a
 * recipe that refuses shows the quantities without a field to change.
 */
export function UsedIngredientsFields({
  used,
  finishing = false,
  confirmationElsewhere = false,
}: UsedIngredientsFieldsProps) {
  const { t } = useTranslation("maker");
  if (used.rows.length === 0) return null;
  const changed = new Map(
    used.differences.map(({ row, used: qty }) => [row.templateId, qty]),
  );
  return (
    <section
      className="space-y-3"
      aria-labelledby="used-ingredients-heading"
      data-testid="maker-used-ingredients"
    >
      <div>
        <h3
          id="used-ingredients-heading"
          className="text-sm font-semibold text-on"
        >
          {t("used.heading")}
        </h3>
        <p className="text-xs text-on-muted">
          {used.rule === "BLOCK"
            ? t("used.blocked")
            : t(finishing ? "used.hintFinish" : "used.hint")}
        </p>
      </div>
      {used.rule === "BLOCK" ? (
        <ul className="space-y-1 text-sm text-on">
          {used.rows.map((row) => (
            <li key={row.templateId}>
              {row.name}: {formatQuantityLocalized(t, row.taken, row.unit)}
            </li>
          ))}
        </ul>
      ) : (
        used.rows.map((row) => (
          <Input
            key={row.templateId}
            label={row.name}
            inputMode="decimal"
            suffix={unitLabel(t, row.unit) || undefined}
            value={used.values[row.templateId] ?? decimalForInput(row.taken, 4)}
            onChange={(e) => used.setValue(row.templateId, e.target.value)}
            error={
              row.templateId in used.values &&
              parseUsed(used.values[row.templateId]) === null
                ? t("used.invalid")
                : undefined
            }
            description={
              changed.has(row.templateId)
                ? t("used.difference", {
                    change: change(t, row, changed.get(row.templateId) ?? 0),
                  })
                : undefined
            }
            data-testid={`maker-used-${row.templateId}`}
          />
        ))
      )}
      {used.rule === "WARN" && used.differences.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-2"
          data-testid="maker-used-warning"
        >
          <p>{t("used.warning")}</p>
          <ul className="list-disc space-y-1 pl-5">
            {used.differences.map(({ row, used: qty }) => (
              <li key={row.templateId}>
                {t("used.warningLine", {
                  name: row.name,
                  taken: formatQuantityLocalized(t, row.taken, row.unit),
                  used: formatQuantityLocalized(t, qty, row.unit),
                  change: change(t, row, qty),
                })}
              </li>
            ))}
          </ul>
          {!confirmationElsewhere && <UsedCheckbox used={used} />}
        </div>
      )}
    </section>
  );
}

/**
 * The tick that changed quantities wait for, for a dialog that keeps it
 * beside its buttons: under a long list it would be scrolled out of view
 * while the confirm button stays disabled.
 */
export function UsedConfirmation({ used }: { used: UsedIngredients }) {
  if (used.rule !== "WARN" || used.differences.length === 0) return null;
  return (
    <div className="shrink-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-on-warning">
      <UsedCheckbox used={used} />
    </div>
  );
}

function UsedCheckbox({ used }: { used: UsedIngredients }) {
  const { t } = useTranslation("maker");
  return (
    <Checkbox
      label={t("used.confirm")}
      checked={used.acknowledged}
      onChange={(e) => used.acknowledge(e.target.checked)}
      data-testid="maker-used-confirm"
    />
  );
}

/** "+1 kg" or "−0.5 kg": what was typed against what the run takes. */
function change(
  t: Parameters<typeof formatQuantityLocalized>[0],
  row: UsedRow,
  qty: number,
): string {
  const delta = qty - row.taken;
  const sign = delta > 0 ? "+" : "−";
  const size = Number(Math.abs(delta).toFixed(4));
  return `${sign}${formatQuantityLocalized(t, size, row.unit)}`;
}
