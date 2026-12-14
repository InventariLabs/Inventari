import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Checkbox,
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
  const [shelfLife, setShelfLife] = useState(
    terms?.min_shelf_life_percent?.toString() ?? "",
  );
  const [asOffer, setAsOffer] = useState(terms?.standing_as_offer ?? false);
  const share = shelfLife.trim() ? Number(shelfLife) : null;
  const shareIsValid =
    share === null || (Number.isInteger(share) && share >= 1 && share <= 100);
  const submit = () => {
    if (!shareIsValid) return;
    save.mutate(
      {
        partnerId,
        data: {
          price_list_id: listId || null,
          payment_terms_days: days.trim() ? Number(days) : null,
          delivery_address: address.trim() || null,
          min_shelf_life_percent: share,
          standing_as_offer: asOffer,
          version: terms?.version,
        },
      },
      { onSuccess: onClose },
    );
  };
  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={t("partner.terms")}>
      <SheetHeader title={t("partner.terms")} onClose={onClose} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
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
          <Input
            label={t("partner.shelfLife")}
            description={t("partner.shelfLifeHint")}
            inputMode="numeric"
            value={shelfLife}
            error={shareIsValid ? undefined : t("partner.shelfLifeRange")}
            onChange={(event) => setShelfLife(event.target.value)}
          />
          <Checkbox
            label={t("partner.standingAsOffer")}
            checked={asOffer}
            onChange={(event) => setAsOffer(event.target.checked)}
          />
        </SheetBody>
        <FormSheetFooter
          isPending={save.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={t("common.save")}
          submitDisabled={!shareIsValid}
          onCancel={onClose}
          onSubmit={submit}
        />
      </form>
    </Sheet>
  );
}
