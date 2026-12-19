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
  useFormGuard,
} from "@/module-sdk";

import type { Terms } from "../api/sales";
import { usePriceLists, useSaveTerms } from "../hooks/useSales";
import { termsDaysOf } from "../lib/terms";

type TermsDraft = {
  listId: string;
  days: string;
  address: string;
  shelfLife: string;
  asOffer: boolean;
};

function draftFrom(terms: Terms | null): TermsDraft {
  return {
    listId: terms?.price_list_id ?? "",
    days: terms?.payment_terms_days?.toString() ?? "",
    address: terms?.delivery_address ?? "",
    shelfLife: terms?.min_shelf_life_percent?.toString() ?? "",
    asOffer: terms?.standing_as_offer ?? false,
  };
}

function changedFrom(draft: TermsDraft, initial: TermsDraft): boolean {
  return (
    draft.listId !== initial.listId ||
    draft.days !== initial.days ||
    draft.address !== initial.address ||
    draft.shelfLife !== initial.shelfLife ||
    draft.asOffer !== initial.asOffer
  );
}

function shareOf(text: string): { value: number | null; valid: boolean } {
  const trimmed = text.trim();
  if (!trimmed) return { value: null, valid: true };
  const value = Number(trimmed);
  const valid = Number.isInteger(value) && value >= 1 && value <= 100;
  return { value: valid ? value : null, valid };
}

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
  const [initial] = useState(() => draftFrom(terms));
  const [draft, setDraft] = useState(initial);
  useFormGuard(changedFrom(draft, initial), t("partner.guardName"));
  const share = shareOf(draft.shelfLife);
  const days = termsDaysOf(draft.days);
  const submit = () => {
    if (!share.valid || !days.valid) return;
    save.mutate(
      {
        partnerId,
        data: {
          price_list_id: draft.listId || null,
          payment_terms_days: days.value,
          delivery_address: draft.address.trim() || null,
          min_shelf_life_percent: share.value,
          standing_as_offer: draft.asOffer,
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
        <SheetBody className="flex flex-col gap-4 p-5">
          <NativeSelect
            label={t("prices.list")}
            value={draft.listId}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, listId: event.target.value }))
            }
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
            value={draft.days}
            error={days.valid ? undefined : t("new.termsRange")}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, days: event.target.value }))
            }
          />
          <Textarea
            label={t("new.address")}
            value={draft.address}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, address: event.target.value }))
            }
          />
          <Input
            label={t("partner.shelfLife")}
            description={t("partner.shelfLifeHint")}
            inputMode="numeric"
            value={draft.shelfLife}
            error={share.valid ? undefined : t("partner.shelfLifeRange")}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                shelfLife: event.target.value,
              }))
            }
          />
          <Checkbox
            label={t("partner.standingAsOffer")}
            checked={draft.asOffer}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, asOffer: event.target.checked }))
            }
          />
        </SheetBody>
        <FormSheetFooter
          isPending={save.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={t("common.save")}
          submitDisabled={!share.valid || !days.valid}
          onCancel={onClose}
          onSubmit={submit}
        />
      </form>
    </Sheet>
  );
}
