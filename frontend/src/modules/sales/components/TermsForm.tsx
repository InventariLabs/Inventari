import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  FormSheetFooter,
  InlineQueryError,
  Input,
  NativeSelect,
  Sheet,
  SheetBody,
  SheetHeader,
  Textarea,
} from "@/module-sdk";

import type { Terms } from "../api/sales";
import { usePriceLists, useSaveTerms } from "../hooks/useSales";

/** A customer's standing terms: which list prices them, how long they have to pay, where goods go. */
export function TermsForm({
  partnerId,
  terms,
  onClose,
}: {
  partnerId: string;
  terms: Terms | null;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const save = useSaveTerms();
  const lists = usePriceLists();
  const [listId, setListId] = useState(terms?.price_list_id ?? "");
  const [days, setDays] = useState(terms?.payment_terms_days?.toString() ?? "");
  const [address, setAddress] = useState(terms?.delivery_address ?? "");
  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={t("partner.terms")}>
      <SheetHeader title={t("partner.terms")} onClose={onClose} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate(
            {
              partnerId,
              data: {
                price_list_id: listId || null,
                payment_terms_days: days.trim() ? Number(days) : null,
                delivery_address: address.trim() || null,
                version: terms?.version,
              },
            },
            { onSuccess: onClose },
          );
        }}
      >
        <SheetBody className="flex flex-col gap-4 p-4">
          <NativeSelect
            label={t("prices.list")}
            value={listId}
            onChange={(event) => setListId(event.target.value)}
          >
            <option value="">{t("partner.noList")}</option>
            {(lists.data?.items ?? []).map((list) => (
              <option key={list.id} value={list.id}>
                {list.name}
              </option>
            ))}
          </NativeSelect>
          {lists.isError ? (
            <InlineQueryError
              error={lists.error}
              onRetry={() => void lists.refetch()}
            />
          ) : null}
          <Input
            label={t("new.terms")}
            inputMode="numeric"
            value={days}
            onChange={(event) => setDays(event.target.value)}
          />
          <Textarea
            label={t("new.address")}
            value={address}
            onChange={(event) => setAddress(event.target.value)}
          />
        </SheetBody>
        <FormSheetFooter
          isPending={save.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={t("common.save")}
          onCancel={onClose}
          onSubmit={() => undefined}
        />
      </form>
    </Sheet>
  );
}
