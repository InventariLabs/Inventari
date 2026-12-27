import { usePartnerPicker } from "@/hooks/usePartnerPicker";
import {
  CUSTOMER_ROLE_TYPES,
  SUPPLIER_ROLE_TYPES,
  partnerRoleOfType,
} from "@/hooks/partnerRoles";

/**
 * The partner dropdown: active partners of the role the type needs (suppliers
 * for receipts, customers for OUT; a return swaps them), as the backend checks
 * on save. OUT is deliberately narrower than the backend, which also takes the
 * partner a return copies from its source. A form reads a chosen partner that
 * is not `selectedOffered` as an empty field.
 */
export function useDocumentPartnerOptions(
  doc:
    | {
        type?: string;
        partner_id?: string | null;
        return_of_id?: string | null;
      }
    | undefined,
  /** The partner held in a form, when it is not the document's saved one. */
  selectedId = doc?.partner_id ?? undefined,
) {
  const goesToCustomer = (doc?.type === "OUT") !== Boolean(doc?.return_of_id);
  const partnerTypes = goesToCustomer
    ? CUSTOMER_ROLE_TYPES
    : SUPPLIER_ROLE_TYPES;
  const picker = usePartnerPicker(
    partnerTypes,
    selectedId,
    // A saved document names its own partner whatever the role (a return of a
    // delivery has a customer).
    selectedId !== undefined && selectedId === doc?.partner_id,
  );
  return {
    partnerTypes,
    partnerRole: partnerRoleOfType(picker.selectedType),
    selectedPartnerOffered: picker.selectedOffered,
    // Named as the partner field of the form takes them.
    fieldProps: {
      partners: picker.options,
      onPartnerSearch: picker.setSearch,
      partnersLoading: picker.loading,
      partnersError: picker.error,
      retryPartners: picker.retry,
    },
  };
}
