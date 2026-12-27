import { useState } from "react";
import { useTranslation } from "react-i18next";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { InlineQueryError } from "@/components/ui/QueryResult";
import {
  useDocumentProfile,
  usePickOrderStrategies,
  useUpdateDocumentProfile,
} from "@/modules/warehouse/hooks/useDocumentProfile";
import { usePageSavePart } from "@/module-sdk";

/**
 * The walk a picking session takes: the default, or an order registered by a
 * module (`register_pick_order_strategy`).
 *
 * Every entry is named from its module's catalogue,
 * `<module>:pickOrderStrategies.<name>`, never by the bare registry name. The
 * default is stored as no choice at all, so switching a module off costs the
 * organization only that walk. The choice waits for the page's Save.
 */
export function PickOrderSection() {
  const { t } = useTranslation("warehouse");
  const { data: profile } = useDocumentProfile();
  const {
    data: strategies = [],
    isError,
    error,
    refetch,
  } = usePickOrderStrategies();
  const updateMutation = useUpdateDocumentProfile();

  // The default leads: it is the walk an organization uses until it chooses.
  const ordered = [
    ...strategies.filter((entry) => entry.is_default),
    ...strategies.filter((entry) => !entry.is_default),
  ];
  const defaultName = strategies.find((entry) => entry.is_default)?.name ?? "";
  const stored = profile?.pick_order_strategy || defaultName;
  // Waits for the page's Save; `null` is "not touched".
  const [choice, setChoice] = useState<string | null>(null);
  const selected = choice ?? stored;

  const save = async () => {
    if (choice === null) return;
    await updateMutation.mutateAsync({
      pick_order_strategy: choice === defaultName ? null : choice,
    });
    setChoice(null);
  };
  usePageSavePart("pickOrder", choice !== null && choice !== stored, save);

  return (
    <section className="space-y-4 md:space-y-6">
      <div>
        <h2 className="text-sm font-semibold text-on">
          {t("profile.pickOrderStrategy")}
        </h2>
        <p className="text-xs text-on-muted mt-1">
          {t("profile.pickOrderStrategyHint")}
        </p>
      </div>
      <div className="space-y-1.5 max-w-md">
        <NativeSelect
          id="profile-pick-order-strategy"
          aria-label={t("profile.pickOrderStrategy")}
          value={selected}
          onChange={(event) => setChoice(event.target.value)}
        >
          {ordered.map((entry) => (
            <option key={entry.name} value={entry.name}>
              {t(entry.label_key, { defaultValue: entry.name })}
            </option>
          ))}
        </NativeSelect>
        {isError && (
          <InlineQueryError error={error} onRetry={() => refetch()} />
        )}
      </div>
    </section>
  );
}
