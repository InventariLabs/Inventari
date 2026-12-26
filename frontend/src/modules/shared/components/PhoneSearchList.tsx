import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PhoneList, PhoneListTop } from "@/module-sdk";
import { matchesSearch } from "@/modules/shared/lib/matchesSearch";

interface PhoneSearchListProps<T> {
  records: readonly T[];
  /** The words of a record the search reads. */
  words: (record: T) => (string | null | undefined)[];
  /** How many records are listed, in words; "5 results" by default. */
  summary?: (count: number) => string;
  sortLabel?: string;
  /** One record's row. */
  children: (record: T) => ReactNode;
}

/**
 * A phone's list whose records are all loaded: the search narrows them in
 * place, and the count says how many are left.
 */
export function PhoneSearchList<T>({
  records,
  words,
  summary,
  sortLabel,
  children,
}: PhoneSearchListProps<T>) {
  const { t } = useTranslation("common");
  const [search, setSearch] = useState("");
  const shown = records.filter((record) =>
    matchesSearch(search, ...words(record)),
  );
  const count = shown.length;
  return (
    <div className="space-y-2">
      <PhoneListTop
        search={{
          value: search,
          onChange: setSearch,
          placeholder: t("search"),
        }}
        summary={summary ? summary(count) : t("results", { count })}
        sortLabel={sortLabel}
      />
      {count === 0 ? (
        <p className="py-8 text-center text-sm text-on-muted">
          {t("noResults")}
        </p>
      ) : (
        <PhoneList>{shown.map(children)}</PhoneList>
      )}
    </div>
  );
}
