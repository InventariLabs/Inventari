import type { ArchivedItem } from "@/types";
import { PHONE_QUERY, PhoneList, useMediaQuery } from "@/module-sdk";
import { ArchivedAssetPhoneRow } from "@/modules/equipment/components/ArchivedAssetPhoneRow";
import { ArchivedAssetRow } from "@/modules/equipment/components/ArchivedAssetRow";

interface ArchivedAssetListProps {
  items: ArchivedItem[];
  /** False drops the checkbox and both actions — a reader restores nothing. */
  selectable: boolean;
  /** A phone's rows show their checkboxes. */
  selecting: boolean;
  selectedIds: Set<string>;
  isRestorePending: boolean;
  isPurgePending: boolean;
  onToggleSelect: (id: string) => void;
  onRestore: (id: string) => void;
  onPurge: (id: string) => void;
}

/** The archived tab's rows, one per archived asset. */
export function ArchivedAssetList({
  items,
  selecting,
  selectedIds,
  ...rowProps
}: ArchivedAssetListProps) {
  if (useMediaQuery(PHONE_QUERY)) {
    return (
      <PhoneList>
        {items.map((item) => (
          <ArchivedAssetPhoneRow
            key={item.id}
            item={item}
            selecting={selecting}
            isSelected={selectedIds.has(item.id)}
            {...rowProps}
          />
        ))}
      </PhoneList>
    );
  }
  return (
    <div className="space-y-2">
      {items.map((item) => (
        <ArchivedAssetRow
          key={item.id}
          item={item}
          isSelected={selectedIds.has(item.id)}
          {...rowProps}
        />
      ))}
    </div>
  );
}
