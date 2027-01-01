import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Plus, Store } from "lucide-react";
import { toast } from "sonner";

import { buttonVariants } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import { SearchableCombobox } from "@/components/ui/SearchableCombobox";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { usePartnerNames, usePartners } from "@/hooks/usePartners";
import { usePartnerPicker } from "@/hooks/usePartnerPicker";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import {
  useCreatePricelist,
  useDeletePricelist,
  usePricelistForPartner,
  usePricelistForTemplate,
  useUpdatePricelist,
} from "../hooks/usePricelist";
import { useProductTemplatesCount } from "../hooks/useProductTemplatesCount";
import {
  documentsProductsApi,
  type CatalogueSearchResult,
} from "@/modules/warehouse/moduleApi";
import { SUPPLIER_ROLE_TYPES, PageActions } from "@/module-sdk";
import type {
  PartnerPricelist,
  PartnerPricelistCreate,
  PartnerPricelistUpdate,
} from "../api/pricelist";
import { PricelistEntriesTable } from "../components/PricelistEntriesTable";
import { PricelistComparisonCard } from "../components/PricelistComparisonCard";
import {
  PricelistFormModal,
  emptyForm,
  type PricelistFormState,
} from "../components/PricelistFormModal";

export default function PricelistPage() {
  const { t } = useTranslation("purchase_orders");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("purchase_orders");
  const canWritePartners = useCanWrite("partners");
  const [partnerId, setPartnerId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const orgCurrency = useDocumentCurrency(null);
  const blankForm = useCallback(
    () => ({ ...emptyForm(), currency: orgCurrency ?? "" }),
    [orgCurrency],
  );
  const [form, setForm] = useState<PricelistFormState>(blankForm);
  const [compareProduct, setCompareProduct] =
    useState<CatalogueSearchResult | null>(null);
  const compareProductId = compareProduct?.product_template_id ?? "";

  // Searched server-side by `SUPPLIER_ROLE_TYPES` as the reader types, so
  // suppliers past one page are reachable.
  const {
    options: supplierOptions,
    setSearch: setSupplierSearch,
    loading: suppliersLoading,
    error: suppliersErrorObject,
    retry: refetchSuppliers,
  } = usePartnerPicker(SUPPLIER_ROLE_TYPES, partnerId);
  const supplierCount = usePartners({
    types: [...SUPPLIER_ROLE_TYPES],
    is_active: true,
    limit: 1,
  });
  const suppliersError = suppliersErrorObject != null;
  const noSuppliers = supplierCount.data?.total === 0;

  const {
    data: entries = [],
    isLoading,
    isError: entriesError,
    error: entriesErrorObject,
    refetch: refetchEntries,
  } = usePricelistForPartner(partnerId);
  const {
    data: compareEntries = [],
    isError: compareFailed,
    error: compareError,
    refetch: refetchCompare,
  } = usePricelistForTemplate(compareProductId);
  const { data: templateCount } = useProductTemplatesCount();
  // Only a resolved zero disables the create button: an empty catalogue makes the
  // form unfillable.
  const catalogEmpty = templateCount === 0;
  const createMutation = useCreatePricelist();
  const updateMutation = useUpdatePricelist();
  const deleteMutation = useDeletePricelist();

  const openCreate = useCallback(() => {
    setForm(blankForm());
    setFormOpen(true);
  }, [blankForm]);

  // Memoised: the shell stores the node, so a new one each render loops the
  // effect.
  const headerActions = useMemo(
    () => (
      <PageActions
        size="default"
        actions={[
          {
            id: "add",
            label: t("pricelist.addPrice"),
            icon: <Plus size={16} aria-hidden="true" />,
            role: "create",
            variant: "primary",
            disabled: !partnerId || catalogEmpty,
            onSelect: openCreate,
          },
        ]}
      />
    ),
    [openCreate, partnerId, catalogEmpty, t],
  );

  useEffect(() => {
    setHeader({
      title: t("pricelist.pageTitle"),
      subtitle: t("pricelist.pageSubtitle"),
      actions: canWrite ? headerActions : undefined,
    });
  }, [t, setHeader, headerActions, canWrite]);

  const openEdit = (entry: PartnerPricelist) => {
    setForm({
      id: entry.id,
      product: {
        product_template_id: entry.product_template_id,
        name: entry.product_name,
        sku: null,
        barcode: null,
        brand: null,
        uom_id: entry.uom_id,
        uom_symbol: entry.uom_symbol ?? null,
        image_url: null,
        is_stub: false,
      },
      unitPrice: String(entry.unit_price),
      currency: entry.currency,
      minQuantity: entry.min_quantity != null ? String(entry.min_quantity) : "",
      validFrom: entry.valid_from,
      validTo: entry.valid_to ?? "",
      notes: entry.notes ?? "",
    });
    setFormOpen(true);
  };

  /** The page's product search, shared by the form and the comparison card. */
  const searchProducts = useCallback(
    (q: string) => documentsProductsApi.productSearch(q),
    [],
  );

  const handleProductSelected = (product: CatalogueSearchResult) => {
    setForm({ ...form, product });
  };

  const handleCompareSelected = (product: CatalogueSearchResult) => {
    setCompareProduct(product);
  };

  const handleSave = async () => {
    if (!partnerId) return;
    try {
      if (!form.product && !form.id) {
        toast.error(t("pricelist.productRequired"));
        return;
      }
      const base = {
        unit_price: Number(form.unitPrice) || 0,
        currency: form.currency,
        min_quantity:
          form.minQuantity.trim() === "" ? null : Number(form.minQuantity),
        valid_from: form.validFrom,
        valid_to: form.validTo.trim() === "" ? null : form.validTo,
        notes: form.notes.trim() === "" ? null : form.notes,
      };
      if (form.id) {
        await updateMutation.mutateAsync({
          id: form.id,
          data: base as PartnerPricelistUpdate,
        });
        toast.success(t("pricelist.updated"));
      } else {
        const data: PartnerPricelistCreate = {
          ...base,
          partner_id: partnerId,
          product_template_id: form.product!.product_template_id,
          uom_id: form.product?.uom_id ?? null,
        };
        await createMutation.mutateAsync(data);
        toast.success(t("pricelist.created"));
      }
      setFormOpen(false);
    } catch (err) {
      // A duplicate (409) gets a translated message and the form stays open.
      if (extractApiErrorCode(err) === "PRICELIST_DUPLICATE") {
        toast.error(t("pricelist.duplicateRefused"));
        return;
      }
      toast.error(extractApiError(err, t("pricelist.saveFailed")));
    }
  };

  // An app dialog, not `window.confirm`: theme, button language, touch targets.
  const [deleteTarget, setDeleteTarget] = useState<PartnerPricelist | null>(
    null,
  );

  const handleDelete = async (entry: PartnerPricelist) => {
    setDeleteTarget(null);
    try {
      await deleteMutation.mutateAsync(entry.id);
      toast.success(t("pricelist.deleted"));
    } catch (err) {
      toast.error(extractApiError(err, t("pricelist.deleteFailed")));
    }
  };

  const supplierNames = usePartnerNames(
    compareEntries.map((e) => e.partner_id),
  );

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="purchase_orders" />
      {/* The supplier scopes the page, so it is a toolbar control, not a
      panel. */}
      <SearchableCombobox
        id="pricelist-supplier"
        label={t("pricelist.supplier")}
        // Spacing so it does not read as a third subtitle line.
        wrapperClassName="w-full sm:w-72 mt-2"
        value={partnerId}
        onChange={(v) => setPartnerId(v)}
        placeholder={t(
          noSuppliers
            ? "pricelist.noSuppliersTitle"
            : "pricelist.selectSupplier",
        )}
        searchPlaceholder={t("form.searchPartner")}
        options={supplierOptions}
        onSearchChange={setSupplierSearch}
        loading={suppliersLoading}
        emptyMessage={
          noSuppliers ? (
            <span>
              {t("pricelist.noSuppliersTitle")}{" "}
              {canWritePartners && (
                <Link
                  to="/partners"
                  className="text-on-primary hover:underline"
                >
                  {t("pricelist.openPartners")}
                </Link>
              )}
            </span>
          ) : (
            t("form.noPartnersFound")
          )
        }
      />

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

      {suppliersError ? (
        // No "choose a supplier" from a list that failed to load.
        <QueryFailure
          error={suppliersErrorObject}
          onRetry={() => refetchSuppliers()}
        />
      ) : partnerId && entriesError ? (
        <QueryFailure
          error={entriesErrorObject}
          onRetry={() => refetchEntries()}
        />
      ) : partnerId ? (
        <PricelistEntriesTable
          entries={entries}
          isLoading={isLoading}
          onEdit={openEdit}
          onDelete={setDeleteTarget}
          readOnly={!canWrite}
          onCreate={openCreate}
          catalogEmpty={catalogEmpty}
        />
      ) : noSuppliers ? (
        <EmptyState
          icon={Store}
          title={t("pricelist.noSuppliersTitle")}
          description={t(
            canWritePartners
              ? "pricelist.noSuppliersDescription"
              : "pricelist.noSuppliersDescriptionReadOnly",
          )}
          primaryAction={
            canWritePartners ? (
              <Link
                to="/partners"
                className={buttonVariants({ variant: "primary" })}
              >
                {t("pricelist.openPartners")}
              </Link>
            ) : undefined
          }
        />
      ) : (
        // With no supplier chosen, ask for one rather than say "No prices yet".
        <EmptyState
          icon={Store}
          title={t("pricelist.noSupplierTitle")}
          description={t(
            canWrite
              ? "pricelist.noSupplierDescription"
              : "pricelist.noSupplierDescriptionReadOnly",
          )}
        />
      )}

      {compareFailed && (
        <InlineQueryError
          error={compareError}
          onRetry={() => void refetchCompare()}
        />
      )}
      <PricelistComparisonCard
        compareProduct={compareProduct}
        entries={compareEntries}
        supplierNames={supplierNames}
        searchProducts={searchProducts}
        onSelect={handleCompareSelected}
        onClear={() => setCompareProduct(null)}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        variant="danger"
        title={t("pricelist.deleteConfirmTitle")}
        message={t("pricelist.deleteConfirm")}
        confirmLabel={t("common:actions.delete")}
        onConfirm={() => deleteTarget && void handleDelete(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
      />

      <PricelistFormModal
        open={formOpen}
        form={form}
        onChange={setForm}
        searchProducts={searchProducts}
        onProductSelected={handleProductSelected}
        onSave={handleSave}
        onClose={() => setFormOpen(false)}
        isSaving={createMutation.isPending || updateMutation.isPending}
      />
    </div>
  );
}
