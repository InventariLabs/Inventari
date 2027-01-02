import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDecimalQty, formatQuantityLocale } from "@/utils/formatters";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ListControlBar, RowLabel } from "@/components/ui/ListControlBar";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import { usePartnerPicker } from "@/hooks/usePartnerPicker";
import {
  LocationCombobox,
  PageActions,
  PhoneListTop,
  SUPPLIER_ROLE_TYPES,
  useLocationsById,
  useRecordOnPhone,
} from "@/module-sdk";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import {
  documentsProductsApi,
  type CatalogueSearchResult,
} from "@/modules/warehouse/moduleApi";
import {
  useReorderRules,
  useCreateReorderRule,
  useUpdateReorderRule,
  useDeleteReorderRule,
  useReplenishmentAlerts,
} from "../hooks/useReorderRules";
import { useProductTemplatesCount } from "../hooks/useProductTemplatesCount";
import type { ReorderRule } from "../api/reorder-rules";
import { ReorderAlertsCard } from "../components/ReorderAlertsCard";
import { ReorderRulesTable } from "../components/ReorderRulesTable";
import {
  ReorderRuleFormModal,
  emptyForm,
  type RuleFormState,
} from "../components/ReorderRuleFormModal";

/** Search, place filter and count over the table; on a phone the filter is in a sheet. */
function RulesTop({
  search,
  onSearch,
  location,
  onLocation,
  shown,
}: {
  search: string;
  onSearch: (value: string) => void;
  location: string;
  onLocation: (id: string) => void;
  shown: number;
}) {
  const { t } = useTranslation("purchase_orders");
  const onPhone = useRecordOnPhone();
  const searchProps = {
    value: search,
    onChange: onSearch,
    placeholder: t("reorderRules.searchPlaceholder"),
  };
  const countLabel = t("reorderRules.count", { count: shown });
  const place = {
    creatable: false,
    value: location,
    onChange: onLocation,
    placeholder: t("reorderRules.allLocations"),
    title: t("reorderRules.location"),
    clearable: true,
    clearLabel: t("reorderRules.allLocations"),
  };
  if (onPhone) {
    return (
      <PhoneListTop
        search={searchProps}
        sheet={{
          activeCount: location ? 1 : 0,
          onClear: () => onLocation(""),
          children: (
            <LocationCombobox {...place} label={t("reorderRules.location")} />
          ),
        }}
        summary={`${shown} ${countLabel}`}
      />
    );
  }
  return (
    <ListControlBar
      search={searchProps}
      resultCount={shown}
      resultCountLabel={countLabel}
      primaryAction={
        <>
          <RowLabel>{t("reorderRules.location")}</RowLabel>
          <div className="w-52">
            <LocationCombobox
              {...place}
              singleLine
              aria-label={t("reorderRules.location")}
            />
          </div>
        </>
      }
    />
  );
}

export default function ReorderRulesPage() {
  const { t } = useTranslation("purchase_orders");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("purchase_orders");
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<RuleFormState>(emptyForm);
  const [search, setSearch] = useState("");
  const [locationFilter, setLocationFilter] = useState("");

  const openCreate = useCallback(() => {
    setForm({ ...emptyForm });
    setFormOpen(true);
  }, []);

  const { data: templateCount } = useProductTemplatesCount();
  // A rule needs a product: only a resolved zero disables the create button.
  const catalogEmpty = templateCount === 0;

  // Memoised: the shell stores the node, so a new one each render loops the
  // effect.
  const headerActions = useMemo(
    () => (
      <PageActions
        size="default"
        actions={[
          {
            id: "add",
            label: t("reorderRules.addRule"),
            icon: <Plus size={16} aria-hidden="true" />,
            role: "create",
            variant: "primary",
            disabled: catalogEmpty,
            onSelect: openCreate,
          },
        ]}
      />
    ),
    [openCreate, t, catalogEmpty],
  );

  useEffect(() => {
    setHeader({
      title: t("reorderRules.pageTitle"),
      subtitle: t("reorderRules.pageSubtitle"),
      actions: canWrite ? headerActions : undefined,
    });
  }, [t, setHeader, headerActions, canWrite]);

  const {
    data: rules = [],
    isLoading,
    isError: rulesFailed,
    error: rulesError,
    refetch: refetchRules,
  } = useReorderRules();
  const {
    data: alerts = [],
    isError: alertsFailed,
    error: alertsError,
    refetch: refetchAlerts,
  } = useReplenishmentAlerts();
  // Pickers offer only places the policy allows, but rules and alerts on screen
  // name theirs by id even when hidden, without reading all locations.
  const { byId: placesById } = useLocationsById([
    ...rules.map((r) => r.location_id),
    ...alerts.map((a) => a.location_id),
  ]);
  // Suppliers are searched server-side, so those past one page are reachable.
  const {
    options: partnerOptions,
    setSearch: setPartnerSearch,
    loading: partnersLoading,
    error: partnersError,
    retry: refetchPartners,
  } = usePartnerPicker(
    SUPPLIER_ROLE_TYPES,
    formOpen ? form.preferredPartnerId || undefined : undefined,
  );
  const partnersFailed = partnersError != null;
  // The API names each rule's supplier, so the list needs no read per partner.
  const partnerNames = useMemo(
    () =>
      new Map(
        rules.flatMap((r) =>
          r.preferred_partner_id && r.preferred_partner_name
            ? [[r.preferred_partner_id, r.preferred_partner_name] as const]
            : [],
        ),
      ),
    [rules],
  );
  const createMutation = useCreateReorderRule();
  const updateMutation = useUpdateReorderRule();
  const deleteMutation = useDeleteReorderRule();

  const alertByRule = useMemo(
    () => new Map(alerts.map((a) => [a.reorder_rule_id, a])),
    [alerts],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rules.filter((rule) => {
      if (q && !rule.product_name.toLowerCase().includes(q)) return false;
      if (locationFilter && rule.location_id !== locationFilter) {
        return false;
      }
      return true;
    });
  }, [rules, search, locationFilter]);

  const locationName = (id: string) => placesById.get(id)?.name ?? id;
  const partnerName = (id: string | null | undefined) =>
    id ? (partnerNames.get(id) ?? id) : "—";

  const openEdit = (rule: ReorderRule) => {
    setForm({
      id: rule.id,
      product: {
        product_template_id: rule.product_template_id,
        // So the form shows the product's name in edit mode, not a UUID.
        name: rule.product_name,
        sku: null,
        barcode: null,
        brand: null,
        // Keeps the unit shown beside the thresholds while editing.
        uom_id: rule.uom_id,
        uom_symbol: rule.uom_symbol,
        image_url: null,
        is_stub: false,
      },
      locationId: rule.location_id,
      // A number input wants a plain point decimal; the wire's "2.000" would show
      // three decimals.
      minQuantity: formatDecimalQty(rule.min_quantity),
      maxQuantity: formatDecimalQty(rule.max_quantity),
      safetyStock: formatDecimalQty(rule.safety_stock),
      preferredPartnerId: rule.preferred_partner_id ?? "",
      notes: rule.notes ?? "",
    });
    setFormOpen(true);
  };

  const handleProductSelected = (product: CatalogueSearchResult) => {
    setForm({ ...form, product });
  };

  const searchProducts = useCallback(
    (q: string) => documentsProductsApi.productSearch(q),
    [],
  );

  // Kept with the product and place it was said about, so that choosing
  // another of either takes it down.
  const [refused, setRefused] = useState<{
    pair: string;
    message: string;
  } | null>(null);
  const pair = `${form.product?.product_template_id} ${form.locationId}`;

  const handleSave = async () => {
    setRefused(null);
    try {
      if (!form.product && !form.id) {
        toast.error(t("reorderRules.productRequired"));
        return;
      }
      if (!form.locationId) {
        toast.error(t("reorderRules.locationRequired"));
        return;
      }
      const base = {
        min_quantity: Number(form.minQuantity) || 0,
        max_quantity: Number(form.maxQuantity) || 0,
        safety_stock: Number(form.safetyStock) || 0,
        preferred_partner_id:
          form.preferredPartnerId === "" ? null : form.preferredPartnerId,
        notes: form.notes.trim() === "" ? null : form.notes,
      };
      // Saving more than the location holds succeeds; the toast names the limit.
      const saved = form.id
        ? await updateMutation.mutateAsync({ id: form.id, data: base })
        : await createMutation.mutateAsync({
            ...base,
            product_template_id: form.product!.product_template_id,
            location_id: form.locationId,
          });
      if (saved.over_capacity) {
        // `max` is what the rule wants (`max_quantity`), `capacity` what the shelf holds
        // (`capacity_max_quantity`); do not swap them.
        toast.warning(
          t("reorderRules.overCapacity", {
            max: formatQuantityLocale(String(saved.max_quantity)),
            capacity: formatQuantityLocale(saved.capacity_max_quantity ?? ""),
          }),
        );
      } else {
        toast.success(
          form.id ? t("reorderRules.updated") : t("reorderRules.created"),
        );
      }
      setFormOpen(false);
    } catch (err) {
      const message = extractApiError(err, t("reorderRules.saveFailed"));
      if (extractApiErrorCode(err) === "REORDER_RULE_EXISTS") {
        setRefused({ pair, message });
      } else {
        toast.error(message);
      }
    }
  };

  // An app dialog, not `window.confirm`: theme, button language, touch targets.
  const [deleteTarget, setDeleteTarget] = useState<ReorderRule | null>(null);

  const handleDelete = async (rule: ReorderRule) => {
    setDeleteTarget(null);
    try {
      await deleteMutation.mutateAsync(rule.id);
      toast.success(t("reorderRules.deleted"));
    } catch (err) {
      toast.error(extractApiError(err, t("reorderRules.deleteFailed")));
    }
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="purchase_orders" />
      {/* A failed list would read "0 rules" as fact, so hide count and
      search. */}
      {!rulesFailed && (
        <RulesTop
          search={search}
          onSearch={setSearch}
          location={locationFilter}
          onLocation={setLocationFilter}
          shown={filtered.length}
        />
      )}

      {/* Only when the catalogue really is empty, next to the disabled
      button. */}
      {catalogEmpty && (
        <p className="text-xs text-on-muted">
          <Link
            to="/inventory/items"
            className="text-on-primary hover:underline"
          >
            {t("productPicker.emptyCatalogHint")}
          </Link>
        </p>
      )}

      {/* Alerts load separately and stay true if the rules fail. */}
      {alertsFailed && (
        <InlineQueryError
          error={alertsError}
          onRetry={() => void refetchAlerts()}
        />
      )}
      {partnersFailed && (
        <InlineQueryError
          error={partnersError}
          onRetry={() => void refetchPartners()}
        />
      )}
      {alerts.length > 0 && (
        <ReorderAlertsCard
          alerts={alerts}
          locationName={locationName}
          canWrite={canWrite}
          rules={rules}
        />
      )}

      {rulesFailed ? (
        <QueryFailure
          error={rulesError}
          message={t("reorderRules.loadFailed")}
          onRetry={() => refetchRules()}
        />
      ) : (
        <ReorderRulesTable
          rules={filtered}
          isLoading={isLoading}
          alertByRule={alertByRule}
          locationName={locationName}
          partnerName={partnerName}
          onEdit={openEdit}
          onDelete={setDeleteTarget}
          readOnly={!canWrite}
          isFiltered={rules.length > 0}
          onCreate={openCreate}
          catalogEmpty={catalogEmpty}
        />
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        variant="danger"
        title={t("reorderRules.deleteConfirmTitle")}
        message={t("reorderRules.deleteConfirm", {
          product: deleteTarget?.product_name,
        })}
        confirmLabel={t("common:actions.delete")}
        onConfirm={() => deleteTarget && void handleDelete(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
      />

      <ReorderRuleFormModal
        open={formOpen}
        form={form}
        onChange={setForm}
        searchProducts={searchProducts}
        onProductSelected={handleProductSelected}
        partnerOptions={partnerOptions}
        onPartnerSearch={setPartnerSearch}
        partnersLoading={partnersLoading}
        locationRefusal={refused?.pair === pair ? refused.message : undefined}
        onSave={handleSave}
        onClose={() => {
          setRefused(null);
          setFormOpen(false);
        }}
        isSaving={createMutation.isPending || updateMutation.isPending}
      />
    </div>
  );
}
