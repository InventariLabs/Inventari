import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Card, Input, extractApiError } from "@/module-sdk";
import type { SlotDataMap } from "@/module-sdk";
import { MODULE, ownFields, saveSettings } from "../curing";

/**
 * The curing calculator on a recipe's page: the cook picks the meat the recipe
 * is sized from, states the curing salt per kilogram, and reads off the grams
 * for the weight on the scale. What is saved lives on the recipe under this
 * module's name; the server refuses an amount above the nitrite limit.
 */
export default function CuringCalculator({
  data,
}: {
  data: SlotDataMap["maker_recipe_extra"];
}) {
  const { t } = useTranslation(MODULE);
  const { recipe } = data;
  const own = ownFields(recipe.meta_data);
  const [base, setBase] = useState(
    String(own.base_template_id ?? recipe.lines?.[0]?.child_template_id ?? ""),
  );
  const [saltPerKg, setSaltPerKg] = useState(String(own.salt_g_per_kg ?? "25"));
  const [meatKg, setMeatKg] = useState("10");
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const salt = Number(meatKg) * Number(saltPerKg);

  const save = async () => {
    setFailed(false);
    try {
      await saveSettings(recipe.id, {
        base_template_id: base,
        salt_g_per_kg: saltPerKg,
      });
      setMessage(t("calculator.saved"));
    } catch (error) {
      setFailed(true);
      // The server answers a limit with its own sentence ("at most 30 g per
      // kg"); show it rather than offer a retry that is refused the same way.
      setMessage(extractApiError(error, t("calculator.saveFailed")));
    }
  };

  return (
    <Card className="p-4 space-y-3" data-testid="cured-meats-calculator">
      <h3 className="text-sm font-semibold text-on">{t("calculator.title")}</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm text-on-secondary">
          {t("calculator.base")}
          <select
            className="mt-1 block w-full rounded-lg border border-gray-300 bg-surface-card p-2 text-sm"
            value={base}
            onChange={(event) => setBase(event.target.value)}
          >
            {(recipe.lines ?? []).map((line) => (
              <option key={line.id} value={line.child_template_id}>
                {line.child_template_name ?? line.child_template_id}
              </option>
            ))}
          </select>
        </label>
        <Input
          label={t("calculator.saltPerKg")}
          inputMode="decimal"
          value={saltPerKg}
          onChange={(event) => setSaltPerKg(event.target.value)}
        />
        <Input
          label={t("calculator.meatKg")}
          inputMode="decimal"
          value={meatKg}
          onChange={(event) => setMeatKg(event.target.value)}
        />
      </div>
      <p className="text-sm text-on">
        {t("calculator.result", {
          salt: Number.isFinite(salt) ? salt.toFixed(1) : "—",
          kg: meatKg,
        })}
      </p>
      <p className="text-xs text-on-muted">
        {t("calculator.limit", { limit: 30 })}
      </p>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" onClick={() => void save()}>
          {t("calculator.save")}
        </Button>
        {message && (
          <span
            className={
              failed ? "text-sm text-red-600" : "text-sm text-on-muted"
            }
            role={failed ? "alert" : "status"}
          >
            {message}
          </span>
        )}
      </div>
    </Card>
  );
}
