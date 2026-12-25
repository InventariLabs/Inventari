import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { PhoneList, PhoneListRow } from "@/module-sdk";
import { formatQuantityValue } from "@/utils/formatters";
import type { ReorderRule, ReplenishmentAlert } from "../api/reorder-rules";

interface ReorderRuleRowsProps {
  rules: ReorderRule[];
  alertByRule: Map<string, ReplenishmentAlert>;
  /** What names a rule, on its row and to a screen reader at its actions. */
  ruleName: (rule: ReorderRule) => string;
  locationName: (id: string) => string;
  partnerName: (id: string | null | undefined) => string;
  onEdit: (rule: ReorderRule) => void;
  onDelete: (rule: ReorderRule) => void;
  readOnly: boolean;
}

/** The reorder rules on a phone: a rule a row, and only the tapped one open. */
export function ReorderRuleRows({
  rules,
  alertByRule,
  ruleName,
  locationName,
  partnerName,
  onEdit,
  onDelete,
  readOnly,
}: ReorderRuleRowsProps) {
  const { t } = useTranslation("purchase_orders");
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <PhoneList>
      {rules.map((rule) => (
        <PhoneListRow
          key={rule.id}
          title={ruleName(rule)}
          onOpen={() =>
            setOpenId((current) => (current === rule.id ? null : rule.id))
          }
          expanded={openId === rule.id}
          value={`${formatQuantityValue(rule.min_quantity)} / ${formatQuantityLocalized(t, rule.max_quantity, rule.uom_symbol)}`}
          subValue={`${t("reorderRules.min")} / ${t("reorderRules.max")}`}
          panel={
            <div className="space-y-2">
              <dl className="grid grid-cols-2 gap-x-4 text-sm">
                <div>
                  <dt className="text-xs text-on-muted">
                    {t("reorderRules.safety")}
                  </dt>
                  <dd className="tabular-nums text-on">
                    {formatQuantityLocalized(
                      t,
                      rule.safety_stock,
                      rule.uom_symbol,
                    )}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-on-muted">
                    {t("reorderRules.preferredPartner")}
                  </dt>
                  <dd className="break-words text-on">
                    {partnerName(rule.preferred_partner_id)}
                  </dd>
                </div>
              </dl>
              {!readOnly && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<Pencil size={14} aria-hidden="true" />}
                    aria-label={`${t("common:actions.edit")} ${ruleName(rule)}`}
                    onClick={() => onEdit(rule)}
                  >
                    {t("common:actions.edit")}
                  </Button>
                  <Button
                    variant="ghostDanger"
                    size="sm"
                    leftIcon={<Trash2 size={14} aria-hidden="true" />}
                    aria-label={`${t("common:actions.delete")} ${ruleName(rule)}`}
                    onClick={() => onDelete(rule)}
                  >
                    {t("common:actions.delete")}
                  </Button>
                </div>
              )}
            </div>
          }
        >
          <p className="break-words text-xs text-on-secondary">
            {locationName(rule.location_id)}
          </p>
          {alertByRule.has(rule.id) && (
            <Badge variant="warning">{t("reorderRules.low")}</Badge>
          )}
        </PhoneListRow>
      ))}
    </PhoneList>
  );
}
