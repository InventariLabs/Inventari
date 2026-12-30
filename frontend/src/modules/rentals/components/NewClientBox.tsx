import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Checkbox, Input } from "@/module-sdk";

import { useCreateClient } from "../hooks/useRentals";

const EMPTY = {
  tax_id: "",
  phone: "",
  email: "",
  street: "",
  postal_code: "",
  city: "",
};

type Detail = keyof typeof EMPTY;

/** What is already known of a client about to be added, such as from their request. */
export interface ClientSuggestion {
  name: string;
  is_consumer: boolean;
  tax_id: string;
  phone: string;
  email: string;
}

const FIELD_LABELS = {
  tax_id: "client.fields.tax_id",
  phone: "client.fields.phone",
  email: "client.fields.email",
  street: "client.fields.street",
  postal_code: "client.fields.postal_code",
  city: "client.fields.city",
} as const;

/** A new client added inside the booking form; only the name is required. */
export function NewClientBox({
  initialName,
  suggested,
  onDraft,
  onCreated,
  onCancel,
}: {
  initialName: string;
  suggested?: ClientSuggestion;
  /** Whether the box holds something typed that is not saved yet. */
  onDraft: (typed: boolean) => void;
  onCreated: (client: { id: string; name: string }) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("rentals");
  const create = useCreateClient();
  const [name, setName] = useState(initialName);
  const [start] = useState(() => ({
    isConsumer: suggested?.is_consumer ?? false,
    details: {
      ...EMPTY,
      tax_id: suggested?.tax_id ?? "",
      phone: suggested?.phone ?? "",
      email: suggested?.email ?? "",
    },
  }));
  const [isConsumer, setIsConsumer] = useState(start.isConsumer);
  const [details, setDetails] = useState(start.details);
  const box = useRef<HTMLDivElement>(null);
  const nameField = useRef<HTMLInputElement>(null);

  // The box opens under its field, below the fold on a short window.
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest" });
    nameField.current?.focus({ preventScroll: true });
  }, []);

  const typed =
    name !== initialName ||
    isConsumer !== start.isConsumer ||
    Object.entries(details).some(
      ([key, value]) => value !== start.details[key as Detail],
    );
  useEffect(() => {
    onDraft(typed);
    return () => onDraft(false);
  }, [typed, onDraft]);

  const ready = Boolean(name.trim()) && !create.isPending;

  function submit() {
    if (!ready) return;
    const filled = Object.fromEntries(
      Object.entries(details).map(([key, value]) => [
        key,
        value.trim() || null,
      ]),
    ) as Record<Detail, string | null>;
    create.mutate(
      { name: name.trim(), is_consumer: isConsumer, ...filled },
      { onSuccess: (client) => onCreated(client) },
    );
  }

  function field(key: Detail, type: "text" | "email" | "tel" = "text") {
    return (
      <Input
        label={t(FIELD_LABELS[key])}
        type={type}
        value={details[key]}
        onChange={(event) =>
          setDetails((current) => ({ ...current, [key]: event.target.value }))
        }
        onKeyDown={submitOnEnter}
      />
    );
  }

  function submitOnEnter(event: React.KeyboardEvent) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    submit();
  }

  return (
    <div
      ref={box}
      role="group"
      aria-label={t("client.title")}
      className="space-y-3 rounded-xl border border-primary-200 bg-primary-50/40 p-3"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="m-0 text-sm font-semibold text-on">
          {t("client.title")}
        </h3>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {t("form.cancel")}
        </Button>
      </div>
      <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input
          ref={nameField}
          label={t("client.fields.name")}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={submitOnEnter}
        />
        {field("tax_id")}
        <div className="flex items-center sm:col-span-2">
          <Checkbox
            id="rentals-client-consumer"
            label={t("client.fields.is_consumer")}
            checked={isConsumer}
            onChange={(event) => setIsConsumer(event.target.checked)}
          />
        </div>
        {field("phone", "tel")}
        {field("email", "email")}
        {field("street")}
        {field("postal_code")}
        {field("city")}
      </div>
      <div className="flex justify-end">
        <Button
          type="button"
          variant="outline"
          disabled={!ready}
          isLoading={create.isPending}
          onClick={submit}
        >
          {t("client.add")}
        </Button>
      </div>
    </div>
  );
}
