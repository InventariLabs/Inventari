import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import { Sheet, SheetHeader } from "@/components/ui/Sheet";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { queryKeys } from "@/hooks/queries/keys";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { invalidation } from "@/lib/api/invalidation";
import { useAppMutation } from "@/lib/api/mutationFactory";
import {
  FormSheetFooter,
  productTemplatesApi,
  type ProductTemplate,
} from "@/module-sdk";
import { decimalForInput, typedDecimal } from "@/utils/formatters";
import { findUom, useUoms } from "@/modules/shared/hooks/useUoms";
import { UomSelect } from "@/modules/shared/components/UomSelect";
import { toast } from "sonner";

interface ProductDefinitionSheetProps {
  templateId: string;
  onClose: () => void;
}

/**
 * A product edited as a product, for one that has no records yet: a product
 * made from a recipe line has nothing in stock to open. Its name, its unit
 * and what one unit weighs or holds are changed here. A product with records
 * keeps its stock and the details a record carries, such as its weight, on
 * those records — on a location, or on the empty record it left — and a
 * shared catalogue product is nobody's to change; the sheet says which and
 * offers no form.
 */
export function ProductDefinitionSheet({
  templateId,
  onClose,
}: ProductDefinitionSheetProps) {
  const { t } = useTranslation("common");
  const template = useQuery({
    queryKey: queryKeys.productTemplates.detail(templateId),
    queryFn: () => productTemplatesApi.get(templateId),
  });
  const stock = useQuery({
    queryKey: queryKeys.productTemplates.stock(templateId),
    queryFn: () => productTemplatesApi.getStock(templateId),
  });
  const failed = template.isError ? template : stock.isError ? stock : null;
  // Only a product with no records and of its own organization has a form
  // here; every other state says where it is changed instead, so once we know
  // it is one of those, the sheet must not promise an edit it will not offer.
  // While the answer is still on its way, keep the title of the way in.
  const readOnlyView = Boolean(
    template.data &&
    (!template.data.organization_id || stock.data?.has_records),
  );
  // With nothing to edit the product's own name heads the sheet, whole.
  const sheetTitle =
    readOnlyView && template.data
      ? template.data.name
      : t("productDefinition.title");

  let body: React.ReactNode;
  if (failed) {
    body = (
      <div className="p-5">
        <InlineQueryError
          error={failed.error}
          message={
            template.isError
              ? t("productDefinition.loadFailed")
              : t("productDefinition.loadFailedStock")
          }
          onRetry={() => void failed.refetch()}
        />
      </div>
    );
  } else if (!template.data || !stock.data) {
    body = <p className="p-5 text-sm text-on-muted">{t("messages.loading")}</p>;
  } else if (!template.data.organization_id) {
    body = (
      <p className="p-5 text-sm text-on-secondary">
        {t("productDefinition.shared")}
      </p>
    );
  } else if (stock.data.has_records) {
    // Where its stock and record-carried details are changed depends on what
    // the list can actually show: stock on hand, only the empty record it
    // left, or nothing but its history. The link goes to the view that has the
    // record, so it never lands on a list with no row for the product.
    const onHand = Number(stock.data.total_quantity) !== 0;
    const listed = onHand || stock.data.has_used_up_records;
    body = (
      <div className="p-5 space-y-3 text-sm text-on-secondary">
        {onHand && (
          <p className="font-medium text-on">
            {t("onHand.inStock", {
              quantity: formatQuantityLocalized(
                t,
                Number(stock.data.total_quantity),
                stock.data.uom_symbol,
              ),
            })}
          </p>
        )}
        {onHand ? (
          <p>{t("productDefinition.hasRecords")}</p>
        ) : stock.data.has_used_up_records ? (
          <p>{t("productDefinition.usedUp")}</p>
        ) : (
          <p>{t("productDefinition.historyOnly")}</p>
        )}
        {listed && (
          <Link
            to={`/inventory/items?search=${encodeURIComponent(
              template.data.name,
            )}${onHand ? "" : "&filter=used-up"}`}
            className="inline-flex min-h-touch md:min-h-0 items-center font-medium text-primary-700 underline"
          >
            {t("productDefinition.openList")}
          </Link>
        )}
      </div>
    );
  } else {
    body = <DefinitionForm template={template.data} onClose={onClose} />;
  }

  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={sheetTitle}>
      <SheetHeader title={sheetTitle} onClose={onClose} className="px-5 py-4">
        {template.data && !readOnlyView && (
          <p className="ml-3 min-w-0 flex-1 break-words text-sm text-on-muted">
            {template.data.name}
          </p>
        )}
      </SheetHeader>
      {body}
    </Sheet>
  );
}

/** One "how much is in one unit" pair, as typed. */
interface Measure {
  value: string;
  uomId: string | null;
}

/** The measure to send: null clears it, undefined means it cannot be read. */
function readMeasure(
  measure: Measure,
): { value: number | null; uomId: string | null } | undefined {
  if (measure.value.trim() === "") return { value: null, uomId: null };
  const value = Number(typedDecimal(measure.value));
  if (!(value > 0) || !measure.uomId) return undefined;
  return { value, uomId: measure.uomId };
}

function DefinitionForm({
  template,
  onClose,
}: {
  template: ProductTemplate;
  onClose: () => void;
}) {
  const { t } = useTranslation("common");
  const { data: unitGroups } = useUoms();
  const [name, setName] = useState(template.name);
  const [uomId, setUomId] = useState(template.uom_id ?? null);
  const [typedWeight, setWeight] = useState<Measure>({
    value: decimalForInput(template.weight_value),
    uomId: template.weight_uom_id ?? null,
  });
  const [typedVolume, setVolume] = useState<Measure>({
    value: decimalForInput(template.volume_value),
    uomId: template.volume_uom_id ?? null,
  });
  const [checked, setChecked] = useState(false);

  const unit = findUom(unitGroups, uomId);
  const kind = unitGroups?.find((c) => c.id === unit?.category_id)?.name;
  // A unit of weight needs no weight of its own, and one of volume no volume.
  const asksWeight = kind !== "Weight";
  const asksVolume = kind !== "Volume";
  // The unit a measure is offered in until the reader picks one: a litre is
  // weighed in kilograms, a piece in grams.
  const offered = (groupName: string, symbol: string) =>
    unitGroups
      ?.find((group) => group.name === groupName)
      ?.uoms?.find((u) => u.symbol === symbol)?.id ?? null;
  const weight = {
    ...typedWeight,
    uomId:
      typedWeight.uomId ?? offered("Weight", kind === "Volume" ? "kg" : "g"),
  };
  const volume = {
    ...typedVolume,
    uomId:
      typedVolume.uomId ?? offered("Volume", kind === "Weight" ? "l" : "ml"),
  };
  const sentWeight = readMeasure(asksWeight ? weight : EMPTY);
  const sentVolume = readMeasure(asksVolume ? volume : EMPTY);

  const save = useAppMutation(
    () =>
      productTemplatesApi.update(template.id, {
        name: name.trim(),
        ...(uomId && uomId !== template.uom_id ? { uom_id: uomId } : {}),
        weight_value: sentWeight?.value ?? null,
        weight_uom_id: sentWeight?.uomId ?? null,
        volume_value: sentVolume?.value ?? null,
        volume_uom_id: sentVolume?.uomId ?? null,
      }),
    (queryClient) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.productTemplates.all,
      });
      invalidation.items(queryClient);
      invalidation.maker(queryClient);
    },
    { errorFallback: t("productDefinition.saveFailed") },
  );

  function submit() {
    setChecked(true);
    if (!name.trim() || !sentWeight || !sentVolume) return;
    save.mutate(undefined, {
      onSuccess: () => {
        toast.success(t("productDefinition.saved"));
        onClose();
      },
    });
  }

  const unitWord = unit ? unitLabel(t, unit.symbol) : "";
  return (
    <>
      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        <Input
          label={t("productDefinition.name")}
          value={name}
          maxLength={255}
          onChange={(e) => setName(e.target.value)}
          error={
            checked && !name.trim()
              ? t("productDefinition.nameNeeded")
              : undefined
          }
        />
        <div className="space-y-1">
          <p className="block text-xs font-medium uppercase text-on-secondary tracking-wide">
            {t("productDefinition.unit")}
          </p>
          <div className="w-28">
            <UomSelect
              compact
              inline
              value={uomId}
              onChange={(id) => setUomId(id)}
            />
          </div>
          {uomId !== (template.uom_id ?? null) && (
            <p className="text-xs text-on-warning">
              {t("productDefinition.unitChanged")}
            </p>
          )}
        </div>
        {asksWeight && unit && (
          <MeasureField
            label={t("productDefinition.weighs", { unit: unitWord })}
            category="Weight"
            measure={weight}
            onChange={setWeight}
            invalid={checked && !sentWeight}
          />
        )}
        {asksVolume && unit && (
          <MeasureField
            label={t("productDefinition.holds", { unit: unitWord })}
            category="Volume"
            measure={volume}
            onChange={setVolume}
            invalid={checked && !sentVolume}
          />
        )}
      </div>
      <FormSheetFooter
        isPending={save.isPending}
        lineCount={0}
        cancelText={t("actions.cancel")}
        submitText={t("actions.save")}
        onCancel={onClose}
        onSubmit={submit}
      />
    </>
  );
}

const EMPTY: Measure = { value: "", uomId: null };

function MeasureField({
  label,
  category,
  measure,
  onChange,
  invalid,
}: {
  label: string;
  category: "Weight" | "Volume";
  measure: Measure;
  onChange: (measure: Measure) => void;
  invalid: boolean;
}) {
  const { t } = useTranslation("common");
  return (
    <div className="space-y-1">
      <div className="flex items-end gap-2">
        <Input
          wrapperClassName="w-40"
          label={label}
          inputMode="decimal"
          value={measure.value}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange({ ...measure, value: e.target.value })}
        />
        <div className="w-28">
          <UomSelect
            compact
            inline
            categoryFilter={[category]}
            value={measure.uomId}
            onChange={(uomId) => onChange({ ...measure, uomId })}
          />
        </div>
      </div>
      {invalid && (
        <p role="alert" className="text-xs text-on-danger font-medium">
          {t("productDefinition.measureInvalid")}
        </p>
      )}
    </div>
  );
}
