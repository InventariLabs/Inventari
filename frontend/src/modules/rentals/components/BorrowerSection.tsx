import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  NativeSelect,
  SearchableCombobox,
  type usePartnerPicker,
} from "@/module-sdk";

import { NewClientBox, type ClientSuggestion } from "./NewClientBox";

type PartnerListFailure = ReturnType<typeof usePartnerPicker>["failure"];

export type Who = "partner" | "member";

const WHO_KEYS: Record<Who, string> = {
  partner: "form.whoKinds.partner",
  member: "form.whoKinds.member",
};

export type BorrowerOption = { id: string; name: string };

/** The client field's id: closing the new-client box gives the focus back to it. */
const BOOKING_PARTNER_FIELD_ID = "rentals-booking-partner";

/**
 * The clients added from this form, beside the ones the register lists. The register
 * answers nothing while its module is off, and the field must still name the client
 * just added. Under typed text a client is offered only when the name matches.
 */
function useAddedClients(
  listed: BorrowerOption[],
  onSearch?: (query: string) => void,
) {
  const [added, setAdded] = useState<BorrowerOption[]>([]);
  const [typed, setTyped] = useState("");
  const query = typed.trim().toLocaleLowerCase();
  const unlisted = added.filter(
    (client) =>
      client.name.toLocaleLowerCase().includes(query) &&
      !listed.some((option) => option.id === client.id),
  );
  return {
    options: [...unlisted, ...listed],
    add: (client: BorrowerOption) =>
      setAdded((current) => [client, ...current]),
    search: (value: string) => {
      setTyped(value);
      onSearch?.(value);
    },
  };
}

export function BorrowerSection({
  who,
  onWho,
  partnerId,
  onPartnerId,
  memberId,
  onMemberId,
  onClientDraft,
  partners,
  partnersLoading,
  partnersFailure,
  onPartnerSearch,
  members,
  suggested,
}: {
  who: Who;
  onWho: (value: Who) => void;
  partnerId: string;
  onPartnerId: (value: string) => void;
  memberId: string;
  onMemberId: (value: string) => void;
  /** Whether the new-client box holds something typed. */
  onClientDraft: (typed: boolean) => void;
  partners: BorrowerOption[];
  partnersLoading?: boolean;
  partnersFailure?: PartnerListFailure;
  onPartnerSearch?: (query: string) => void;
  members: BorrowerOption[];
  /** A client the register lacks: the box to add them opens filled in. */
  suggested?: ClientSuggestion;
}) {
  const { t } = useTranslation("rentals");
  // Held here, not in the client field, which unmounts when "Member" is chosen.
  const clients = useAddedClients(partners, onPartnerSearch);
  return (
    <fieldset className="flex flex-col gap-2.5">
      <legend className="mb-2 text-sm font-semibold">{t("form.who")}</legend>
      <div className="flex flex-wrap gap-2 md:gap-1.5">
        {(["partner", "member"] as Who[]).map((kind) => (
          <Button
            key={kind}
            type="button"
            variant={who === kind ? "primary" : "outline"}
            aria-pressed={who === kind}
            className="rounded-full"
            onClick={() => onWho(kind)}
          >
            {t(WHO_KEYS[kind])}
          </Button>
        ))}
      </div>
      {who === "partner" ? (
        <BookingClientField
          partnerId={partnerId}
          onPartnerId={onPartnerId}
          partners={clients.options}
          partnersLoading={partnersLoading}
          partnersFailure={partnersFailure}
          onPartnerSearch={clients.search}
          onAdded={clients.add}
          onDraft={onClientDraft}
          suggested={suggested}
        />
      ) : (
        <NativeSelect
          label={t("form.member")}
          value={memberId}
          onChange={(event) => onMemberId(event.target.value)}
        >
          <option value="">{t("form.chooseMember")}</option>
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </NativeSelect>
      )}
    </fieldset>
  );
}

/** The client field, with the box that adds a client the list lacks. */
function BookingClientField({
  partnerId,
  onPartnerId,
  partners,
  partnersLoading,
  partnersFailure,
  onPartnerSearch,
  onAdded,
  onDraft,
  suggested,
}: {
  partnerId: string;
  onPartnerId: (value: string) => void;
  partners: BorrowerOption[];
  partnersLoading?: boolean;
  partnersFailure?: PartnerListFailure;
  onPartnerSearch: (query: string) => void;
  onAdded: (client: BorrowerOption) => void;
  onDraft: (typed: boolean) => void;
  suggested?: ClientSuggestion;
}) {
  const { t } = useTranslation("rentals");
  // The name typed into the list, while the box for a new client is open.
  const [typedName, setAdding] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const offered = suggested && !partnerId && !dismissed ? suggested : undefined;
  const adding = typedName ?? offered?.name ?? null;

  function close() {
    setDismissed(true);
    document.getElementById(BOOKING_PARTNER_FIELD_ID)?.focus();
    setAdding(null);
  }

  return (
    <div>
      <SearchableCombobox
        id={BOOKING_PARTNER_FIELD_ID}
        label={t("form.partner")}
        options={partners}
        onSearchChange={onPartnerSearch}
        loading={partnersLoading}
        failure={partnersFailure}
        value={partnerId}
        onChange={onPartnerId}
        placeholder={t("form.choosePartner")}
        searchPlaceholder={t("form.searchPartner")}
        emptyMessage={t("form.noPartnersFound")}
        title={t("form.partner")}
        createLabel={t("client.new")}
        onCreateNew={setAdding}
        alwaysOfferCreate
      />
      {adding !== null ? (
        <div className="mt-3">
          <NewClientBox
            initialName={adding}
            suggested={offered}
            onDraft={onDraft}
            onCreated={(client) => {
              // The typed query filters out the client just added; clearing it lets
              // the field show their name.
              onPartnerSearch("");
              onAdded(client);
              onPartnerId(client.id);
              close();
            }}
            onCancel={close}
          />
        </div>
      ) : null}
    </div>
  );
}
