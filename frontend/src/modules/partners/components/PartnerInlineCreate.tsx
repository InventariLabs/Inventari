import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { extractApiError } from "@/lib/errors";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { useCreatePartner } from "@/modules/partners/hooks/usePartners";
import {
  partnerRoleOf,
  partnerRoleOfType,
  type PartnerRole,
} from "@/hooks/partnerRoles";
import type { PartnerType, SavedPartner } from "@/types";

const QUICK_TYPES: PartnerType[] = ["SUPPLIER", "CUSTOMER", "BOTH"];

/** Pick the wording for the role the calling field named, or the generic one. */
function forRole(
  role: PartnerRole | null,
  customer: string,
  supplier: string,
  generic: string,
): string {
  if (role === "customer") return customer;
  if (role === "supplier") return supplier;
  return generic;
}

interface PartnerInlineCreateProps {
  initialName: string;
  /**
   * The roles the calling field accepts, the only ones offered, starting on the first:
   * the field's picker could not show a partner of another role. Absent, the generic
   * quick set is offered.
   */
  roleTypes?: readonly PartnerType[];
  onCreated: (partner: SavedPartner) => void;
  onCancel: () => void;
  /**
   * Id of the field that opened the layer, which gets the focus back. Otherwise it
   * falls to the page body as the layer unmounts, and behind a dialog the next Tab
   * would leave.
   */
  returnFocusId?: string;
}

export function PartnerInlineCreate({
  initialName,
  roleTypes,
  onCreated,
  onCancel,
  returnFocusId,
}: PartnerInlineCreateProps) {
  const { t } = useTranslation(["partners", "common"]);
  const createMutation = useCreatePartner();
  const offeredTypes = roleTypes ?? QUICK_TYPES;
  const partnerRole = partnerRoleOf(roleTypes);
  const title = forRole(
    partnerRole,
    t("inlineCreateCustomerTitle"),
    t("inlineCreateSupplierTitle"),
    t("form.createTitle"),
  );
  const hint = forRole(
    partnerRole,
    t("inlineCreateCustomerHint"),
    t("inlineCreateSupplierHint"),
    t("inlineCreateHint"),
  );
  const submitLabel = forRole(
    partnerRole,
    t("actions.addCustomer"),
    t("actions.addSupplier"),
    t("actions.addPartner"),
  );
  const [name, setName] = useState(initialName);
  const [type, setType] = useState<PartnerType>(offeredTypes[0] ?? "SUPPLIER");
  // A country that requires a partner's tax ID refuses to confirm the document without
  // one, unless the partner is a private person, who has none.
  const [taxId, setTaxId] = useState("");
  const [isConsumer, setIsConsumer] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);

  // The layer opens under its field, below the fold on a short window: bring all of it
  // into view, then focus the name without a second scroll.
  useEffect(() => {
    layerRef.current?.scrollIntoView?.({ block: "nearest" });
    nameRef.current?.focus({ preventScroll: true });
    nameRef.current?.select();
  }, []);

  // Two frames on, once the layer is gone: if nobody took the focus it is on the body,
  // so give it back to the field.
  useEffect(() => {
    if (!returnFocusId) return;
    return () => {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const active = document.activeElement;
          if (!active || active === document.body) {
            document.getElementById(returnFocusId)?.focus();
          }
        }),
      );
    };
  }, [returnFocusId]);

  const handleCreate = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error(t("common:validation.nameRequired"));
      return;
    }

    createMutation.mutate(
      {
        name: trimmed,
        type,
        tax_id: taxId.trim() || null,
        is_consumer: isConsumer,
      },
      {
        onSuccess: (partner) => {
          // With a tax ID, or for a private person, only the address is left to fill
          // in; this layer never asks for one. The field's role, or else the partner's
          // type, decides the wording. The calls are literal so the unused-key check
          // sees every sentence.
          const name = partner.name;
          const addressOnly = Boolean(partner.tax_id || partner.is_consumer);
          const noticeRole = partnerRole ?? partnerRoleOfType(partner.type);
          toast.success(
            addressOnly
              ? forRole(
                  noticeRole,
                  t("inlineCreateCustomerSuccessAddress", { name }),
                  t("inlineCreateSupplierSuccessAddress", { name }),
                  t("inlineCreateSuccessAddress", { name }),
                )
              : forRole(
                  noticeRole,
                  t("inlineCreateCustomerSuccess", { name }),
                  t("inlineCreateSupplierSuccess", { name }),
                  t("inlineCreateSuccess", { name }),
                ),
          );
          onCreated(partner);
        },
        onError: (err: unknown) => {
          toast.error(extractApiError(err, t("errors.createFailed")));
        },
      },
    );
  };

  const handleNameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleCreate();
    }
  };

  return (
    <div
      ref={layerRef}
      className="rounded-xl border border-primary-200 bg-primary-50/40 p-3 space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-on">{title}</h3>
          <p className="text-xs text-on-secondary mt-0.5">{hint}</p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {t("common:form.cancel")}
        </Button>
      </div>

      <div className="field-row grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input
          ref={nameRef}
          label={t("fields.name")}
          aria-required="true"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={handleNameKeyDown}
          placeholder={t("form.namePlaceholder")}
        />
        <NativeSelect
          label={t("fields.type")}
          value={type}
          onChange={(e) => setType(e.target.value as PartnerType)}
        >
          {offeredTypes.map((pt) => (
            <option key={pt} value={pt}>
              {t(`types.${pt}`)}
            </option>
          ))}
        </NativeSelect>
        <Input
          label={t("fields.taxId")}
          value={taxId}
          onChange={(e) => setTaxId(e.target.value)}
          onKeyDown={handleNameKeyDown}
          placeholder={t("form.taxIdPlaceholder")}
        />
        <div className="flex items-center sm:h-control md:h-10">
          <Checkbox
            id="partner-inline-create-consumer"
            label={t("fields.isConsumer")}
            checked={isConsumer}
            onChange={(e) => setIsConsumer(e.target.checked)}
          />
        </div>
      </div>

      <div className="flex justify-end">
        <Button
          type="button"
          data-testid="partner-inline-create-submit"
          onClick={handleCreate}
          disabled={createMutation.isPending || !name.trim()}
        >
          {createMutation.isPending ? t("form.saving") : submitLabel}
        </Button>
      </div>
    </div>
  );
}
