import { forwardRef, useImperativeHandle, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  CUSTOMER_ROLE_TYPES,
  SearchableCombobox,
  useCanWrite,
  useModules,
  usePartnerPicker,
} from "@/module-sdk";

import { usePartnerCreateLayer } from "../hooks/usePartnerCreateLayer";
import { PartnerInlineCreate } from "./PartnerInlineCreate";

export interface CustomerPickerHandle {
  /**
   * Closes the new-customer form if it is open and says whether it did, so a
   * dialog can spend one Escape on that form before it spends one on itself.
   */
  dismissCreate: () => boolean;
}

interface CustomerPickerProps {
  id: string;
  label: string;
  value: string;
  onChange: (partnerId: string) => void;
  placeholder: string;
  searchPlaceholder: string;
}

/**
 * The customer field of an order, a price or a link: the organization's
 * customers looked up as the reader types, and the form that adds one the list
 * lacks, for an account that may write partners.
 */
export const CustomerPicker = forwardRef<
  CustomerPickerHandle,
  CustomerPickerProps
>(function CustomerPicker(
  { id, label, value, onChange, placeholder, searchPlaceholder },
  ref,
) {
  const { t } = useTranslation("partners");
  const canWrite = useCanWrite("partners");
  const canCreate = useModules().isModuleEnabled("partners") && canWrite;
  const picker = usePartnerPicker(CUSTOMER_ROLE_TYPES, value || undefined);
  const [typed, setTyped] = useState("");
  const create = usePartnerCreateLayer({
    roleTypes: CUSTOMER_ROLE_TYPES,
    onAccepted: onChange,
  });

  useImperativeHandle(
    ref,
    () => ({
      dismissCreate: () => {
        if (!create.open) return false;
        create.handleCancel();
        return true;
      },
    }),
    [create],
  );

  return (
    <div>
      <SearchableCombobox
        id={id}
        label={label}
        title={label}
        options={picker.options}
        onSearchChange={(query) => {
          setTyped(query.trim());
          picker.setSearch(query);
        }}
        loading={picker.loading}
        failure={picker.failure}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        searchPlaceholder={searchPlaceholder}
        emptyMessage={
          typed ? t("picker.noSuchCustomer") : t("picker.noCustomersYet")
        }
        createLabel={canCreate ? t("actions.addCustomer") : undefined}
        onCreateNew={canCreate ? create.handleCreate : undefined}
        alwaysOfferCreate
      />
      {create.open ? (
        <div className="mt-3">
          <PartnerInlineCreate
            initialName={create.query}
            roleTypes={CUSTOMER_ROLE_TYPES}
            onCreated={create.handleCreated}
            onCancel={create.handleCancel}
            returnFocusId={id}
          />
        </div>
      ) : null}
    </div>
  );
});
