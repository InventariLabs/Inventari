import { useDocumentProfile } from "@/modules/warehouse/hooks/useDocumentProfile";
import {
  listsDocumentValue,
  showsDocumentValue,
} from "@/modules/warehouse/types";

/**
 * Whether price, VAT, totals or a value warning belong on this document's
 * screens. Its own file so tests can fake `useDocumentProfile` and keep the
 * rule real.
 */
export function useShowDocumentValue(type: string): boolean {
  const { data: profile } = useDocumentProfile();
  return showsDocumentValue(type, profile?.value_tracking_enabled ?? false);
}

/** The same question for a row of a list: see `listsDocumentValue`. */
export function useListsDocumentValue(type: string): boolean {
  const { data: profile } = useDocumentProfile();
  return listsDocumentValue(type, profile?.value_tracking_enabled ?? false);
}
