import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { PHONE_QUERY, PhoneList } from "@/module-sdk";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import {
  DocumentListItem,
  DocumentPhoneRow,
} from "@/modules/warehouse/components/DocumentListItem";
import { useDocumentProfile } from "@/modules/warehouse/hooks/useDocumentProfile";
import { documentTypeName } from "@/modules/warehouse/lib/documentTypeName";
import type {
  DocumentType,
  WarehouseDocumentRow,
} from "@/modules/warehouse/types";

interface DocumentRowsProps {
  documents: WarehouseDocumentRow[];
  /** A tap on a row ticks it instead of opening the document. */
  selectionActive: boolean;
  rowProps: (
    doc: WarehouseDocumentRow,
  ) => ComponentProps<typeof DocumentListItem>;
}

/** The documents list's rows: cards from `md` up, the phone's list below. */
export function DocumentRows({
  documents,
  selectionActive,
  rowProps,
}: DocumentRowsProps) {
  const { t } = useTranslation("warehouse");
  const isPhone = useMediaQuery(PHONE_QUERY);
  // The organization's own words for the types.
  const { data: profile } = useDocumentProfile();

  if (!isPhone) {
    return documents.map((doc) => (
      <DocumentListItem
        key={doc.id}
        {...rowProps(doc)}
        selectionActive={selectionActive}
      />
    ));
  }

  return (
    <PhoneList>
      {documents.map((doc) => (
        <DocumentPhoneRow
          key={doc.id}
          {...rowProps(doc)}
          selectionActive={selectionActive}
          typeName={documentTypeName(
            t,
            doc.type as DocumentType,
            profile?.type_labels?.[doc.type],
          )}
        />
      ))}
    </PhoneList>
  );
}
