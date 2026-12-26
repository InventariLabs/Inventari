import { useTranslation } from "react-i18next";
import { PhoneListTop, type PhoneListTopProps } from "@/module-sdk";
import {
  ProductionFilterFields,
  useProductionSorts,
  type ProductionFilterFieldsProps,
} from "@/modules/maker/components/ProductionListFilters";

interface ProductionPhoneTopProps extends ProductionFilterFieldsProps {
  search: NonNullable<PhoneListTopProps["search"]>;
  statusTabs: {
    value: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
  };
  /** Every batch the filters leave, on all pages. */
  total: number;
  /** The batches of this page, and those of them the search leaves. */
  onPage: number;
  found: number;
  /** The list is loading or failed, so there is nothing to count. */
  unanswered: boolean;
  onReset: () => void;
}

/** The batch list's top on a phone. */
export function ProductionPhoneTop({
  search,
  statusTabs,
  total,
  onPage,
  found,
  unanswered,
  onReset,
  ...fields
}: ProductionPhoneTopProps) {
  const { t } = useTranslation("maker");
  const sorts = useProductionSorts();
  const chips = statusTabs.options.map(({ value, label }) => ({
    key: value,
    label,
    active: statusTabs.value === value,
    onToggle: () => statusTabs.onChange(value),
  }));
  // The search reads the rows of this page alone, so over a longer list its
  // count must not pass for the whole list's.
  const searching = search.value.trim().length > 0;
  const counted =
    searching && total > onPage
      ? t("productionList.foundOnPage", { found })
      : t("productionList.count", { count: searching ? found : total });

  return (
    <PhoneListTop
      search={search}
      chips={chips}
      summary={unanswered ? undefined : counted}
      sortLabel={sorts.find((option) => option.value === fields.sort)?.label}
      sheet={{
        activeCount: [fields.dateFrom, fields.dateTo].filter(Boolean).length,
        onClear: onReset,
        children: <ProductionFilterFields {...fields} />,
      }}
    />
  );
}
