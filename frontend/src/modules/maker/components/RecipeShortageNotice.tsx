import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, PackagePlus, ShoppingCart } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { Sheet, SheetBody, SheetFooter } from "@/components/ui/Sheet";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { extractApiError } from "@/lib/errors";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { ratePer } from "@/modules/shared/lib/priceRate";
import { useStorages } from "@/modules/shared/hooks/useStorages";
import { currencySymbol, formatUnitPrice } from "@/utils/formatters";
import { heldText } from "@/modules/maker/lib/heldText";
import {
  coarserUnitOf,
  finerUnitOf,
  fromFinerQty,
  readableQty,
} from "@/modules/maker/lib/readableQty";
import {
  useAddIngredientStock,
  useOrderRecipeShortages,
} from "@/modules/maker/hooks/useRecipes";
import type { AvailabilityResponse } from "@/modules/maker/types/maker";

type AvailabilityItem = AvailabilityResponse["ingredients"][number];

interface RecipeShortageNoticeProps {
  recipeId: string;
  availability: AvailabilityResponse | undefined;
  /** The account has items:write. */
  canAddStock: boolean;
  /** Purchasing is on and the account may write it. */
  canOrder: boolean;
  /**
   * The recipe has made a batch. Before its first one an empty pantry is where
   * every recipe starts, so the notice is one quiet line.
   */
  used: boolean;
  onOrdered?: () => void;
}

function isShort(item: AvailabilityItem): boolean {
  // A null shortage means the formula's measure cannot be compared with the
  // shelf's, and the run is refused for it too.
  return item.shortage === null || Number(item.shortage) > 0;
}

/**
 * What one batch needs that the records do not hold, at the top of the
 * formula's page. The user can enter the stock they have, one record per
 * ingredient, or order what they lack when purchasing is on.
 */
export function RecipeShortageNotice({
  recipeId,
  availability,
  canAddStock,
  canOrder,
  used,
  onOrdered,
}: RecipeShortageNoticeProps) {
  const { t } = useTranslation("maker");
  const orderShortages = useOrderRecipeShortages();
  const [stockOpen, setStockOpen] = useState(false);
  // What the order made out: the notice then says the missing quantity is on
  // order instead of offering to order it again.
  const [ordered, setOrdered] = useState<{
    id: string | null;
    number: string | null;
  } | null>(null);

  const short = useMemo(
    () => (availability?.ingredients ?? []).filter(isShort),
    [availability],
  );
  if (short.length === 0) return null;

  // A line whose unit cannot be compared with the shelf's is named apart: no
  // stock bought or entered would close it.
  const missing = short.filter((item) => item.shortage !== null);
  const mismatched = short.filter((item) => item.shortage === null);
  const namesOf = (items: AvailabilityItem[]) =>
    items
      .slice(0, 3)
      .map((item) => item.child_template_name)
      .filter(Boolean)
      .join(", ");

  // In the recipe line's own unit: a 20 g ingredient is missing 20 g, not the
  // whole piece its stock is counted in.
  const missingText = (item: AvailabilityItem) => {
    const shown = readableQty(item.shortage, item.uom_symbol);
    return t("shortage.missing", {
      quantity: formatQuantityLocalized(t, shown.qty, shown.symbol),
    });
  };

  async function order() {
    try {
      const result = await orderShortages.mutateAsync(recipeId);
      if (result.purchase_order_id === null) {
        if ((result.already_ordered_count ?? 0) > 0)
          setOrdered({ id: null, number: null });
        toast.success(
          (result.already_ordered_count ?? 0) > 0
            ? t("shortage.alreadyOrdered")
            : t("shortage.nothingToOrder"),
        );
      } else {
        setOrdered({
          id: result.purchase_order_id ?? null,
          number: result.number ?? null,
        });
        toast.success(
          t("shortage.ordered", {
            number: result.number ?? "",
            lines: result.added_count,
          }),
        );
        onOrdered?.();
      }
    } catch (err) {
      toast.error(extractApiError(err, t("shortage.orderFailed")));
    }
  }

  const stockSheet = stockOpen && (
    <AddIngredientStockSheet
      onClose={() => setStockOpen(false)}
      items={missing}
    />
  );

  // The quiet line cannot say that a unit does not compare, or that stock on
  // hold is there to be released.
  const needsNaming = short.some(
    (item) => item.shortage === null || heldText(t, item),
  );
  if (!used && !needsNaming) {
    const total = availability?.ingredients.length ?? 0;
    return (
      <>
        <div
          className="flex flex-wrap items-center gap-3 text-sm text-on-secondary"
          data-testid="maker-recipe-have"
        >
          <span>
            {t("shortage.have", { have: total - short.length, count: total })}
          </span>
          <span className="break-words">
            {t("shortage.missingNames", { names: namesOf(short) })}
          </span>
          {canAddStock && (
            <Button
              size="sm"
              variant="outline"
              leftIcon={<PackagePlus size={14} />}
              onClick={() => setStockOpen(true)}
              data-testid="maker-recipe-add-stock"
            >
              {t("shortage.addStock")}
            </Button>
          )}
        </div>
        {stockSheet}
      </>
    );
  }

  return (
    <>
      <Card
        className="p-4 border-amber-200 bg-amber-50/60 dark:border-amber-900/60 dark:bg-amber-950/20"
        data-testid="maker-recipe-shortage-notice"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle
            size={18}
            className="shrink-0 mt-0.5 text-amber-600"
            aria-hidden
          />
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-sm font-semibold text-on">
              {missing.length > 0
                ? t("shortage.title")
                : t("shortage.titleUnit")}
            </h2>
            {mismatched.length > 0 && (
              <p className="text-xs text-on-muted">
                {t("shortage.unitBody", { names: namesOf(mismatched) })}
              </p>
            )}
            <ul className="text-xs text-on-muted space-y-0.5">
              {short.map((item) => (
                <li key={item.child_template_id} className="break-words">
                  <span className="text-on">
                    {item.child_template_name ?? item.child_template_id}
                  </span>
                  {" — "}
                  {item.shortage === null
                    ? t("shortage.unmeasurable")
                    : [missingText(item), heldText(t, item)]
                        .filter(Boolean)
                        .join(" · ")}
                </li>
              ))}
            </ul>
            {ordered && (
              <p
                className="text-xs text-on"
                data-testid="maker-recipe-on-order"
              >
                {t("shortage.onOrder")}
                {ordered.id && (
                  <>
                    {" "}
                    <Link
                      to={`/purchase-orders/${ordered.id}`}
                      className="underline"
                    >
                      {ordered.number ?? ordered.id}
                    </Link>
                  </>
                )}
              </p>
            )}
            {((canAddStock && missing.length > 0) ||
              (canOrder && missing.length > 0 && !ordered)) && (
              <div className="flex flex-wrap gap-2 pt-1">
                {canAddStock && missing.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<PackagePlus size={14} />}
                    onClick={() => setStockOpen(true)}
                    data-testid="maker-recipe-add-stock"
                  >
                    {t("shortage.addStock")}
                  </Button>
                )}
                {canOrder && missing.length > 0 && !ordered && (
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<ShoppingCart size={14} />}
                    onClick={() => void order()}
                    disabled={orderShortages.isPending}
                    data-testid="maker-recipe-order-shortage"
                  >
                    {t("shortage.order")}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </Card>

      {stockSheet}
    </>
  );
}

interface AddIngredientStockSheetProps {
  onClose: () => void;
  items: AvailabilityItem[];
}

interface StockRow {
  quantity: string;
  /** What the whole quantity cost, as a receipt says it. */
  paid: string;
}

const EMPTY_ROW: StockRow = { quantity: "", paid: "" };

/**
 * The API refuses a negative price, and sending it through the rate would drop
 * it and record the goods as costing nothing. The field is optional, and zero
 * is a real answer: goods that came for free.
 */
function negativePaid(row: StockRow): boolean {
  return row.paid.trim() !== "" && Number(row.paid) < 0;
}

/**
 * How one ingredient is entered: in the unit the shelf counts, or in the
 * recipe's own where that is its finer one (salt written in grams, kept in
 * kilograms). Never by the size of what is missing: 2.4 typed for meat must not
 * turn into grams because little of it is short.
 */
function entryOf(item: AvailabilityItem) {
  const stockUnit = item.to_buy_uom_symbol ?? item.uom_symbol ?? null;
  const finer = finerUnitOf(stockUnit);
  const inFiner = finer !== null && item.uom_symbol === finer;
  return {
    typedUnit: inFiner ? finer : stockUnit,
    stockUnit: stockUnit,
    stocked: (typed: string) =>
      inFiner && stockUnit ? fromFinerQty(typed, stockUnit) : typed,
  };
}

/**
 * Add stock the records do not hold yet for the ingredients a batch lacks. Each
 * row says what is recorded already, or somebody counting the shelf would type
 * the total and have that part twice. One record per ingredient, posting a movement and a cost layer at the price of one unit.
 *
 * People know what a bag cost, not a gram of it, so the row asks for the
 * quantity and what it cost and works out the rate: a 20 g bag for 2.50 is
 * 0.125 a gram. The quantity starts empty, since only the person knows what
 * there is to add. The price is optional.
 */
export function AddIngredientStockSheet({
  onClose,
  items,
}: AddIngredientStockSheetProps) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  // A general picker: the organization's own shelves, not a module's virtual
  // counterparts.
  const {
    data: listed,
    isLoading: locationsLoading,
    isError: locationsFailed,
  } = useStorages(undefined, {
    excludeModuleContexts: true,
    excludeHeldBack: true,
  });
  // Production does not draw from a place at a partner, so stock entered there
  // would leave the shortage standing.
  const locations = useMemo(
    () => (listed ?? []).filter((location) => !location.at_partner_name),
    [listed],
  );
  const addStock = useAddIngredientStock();
  const [locationId, setLocationId] = useState("");
  const [rows, setRows] = useState<Record<string, StockRow>>({});
  // Rows already written when a later one failed leave the sheet, or a retry
  // would count their stock twice.
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const remaining = items.filter(
    (item) => !savedIds.includes(item.child_template_id),
  );

  // A single place is the answer; among several the person says where the
  // delivery went.
  useEffect(() => {
    if (locationId !== "" || locations.length !== 1) return;
    setLocationId(locations[0].id);
  }, [locationId, locations]);

  const rowsToSave = remaining.filter((item) => {
    const row = rows[item.child_template_id];
    return row !== undefined && Number(row.quantity) > 0;
  });
  // The row says the refusal too, and no stock is written while it stands.
  const hasNegativePaid = rowsToSave.some((item) =>
    negativePaid(rows[item.child_template_id]),
  );

  async function save() {
    if (locationId === "" || hasNegativePaid) return;
    const toSave = rowsToSave;
    let saved = 0;
    // The ingredient whose row is being written, for a refusal to name.
    let writing = "";
    try {
      for (const item of toSave) {
        writing = item.child_template_name ?? t("shortage.stockFallbackName");
        const row = rows[item.child_template_id];
        const quantity = entryOf(item).stocked(row.quantity);
        await addStock.mutateAsync({
          name: writing,
          template_id: item.child_template_id,
          location_id: locationId,
          quantity,
          purchase_price: ratePer(row.paid, quantity),
        });
        saved += 1;
        setSavedIds((prev) => [...prev, item.child_template_id]);
      }
      toast.success(t("shortage.stockSaved"));
      onClose();
    } catch (err) {
      // The rows already written leave the sheet, so a retry enters only what
      // is left; the message says how many landed.
      const reason = extractApiError(err, t("shortage.stockSaveFailed"), {
        quantity: t("shortage.quantity"),
        purchase_price: t("shortage.paid"),
      });
      const refused = `${writing} — ${reason}`;
      if (saved === 0) toast.error(refused);
      else
        toast.error(
          t("shortage.stockSavePartial", { saved, total: toSave.length }),
          { description: refused },
        );
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      maxWidth="md"
      aria-labelledby="maker-add-stock-title"
    >
      <SheetBody className="p-5 space-y-4">
        <div>
          <h2
            id="maker-add-stock-title"
            className="text-base md:text-lg font-semibold text-on"
          >
            {t("shortage.addStockTitle")}
          </h2>
          <p className="text-sm text-on-muted mt-1">
            {t("shortage.addStockHint")}
          </p>
        </div>

        <NativeSelect
          label={t("shortage.location")}
          value={locationId}
          onChange={(e) => setLocationId(e.target.value)}
          error={locationsFailed ? t("shortage.locationsFailed") : undefined}
          disabled={locationsLoading || locations.length === 0}
          data-testid="maker-add-stock-location"
        >
          {locations.length === 0 ? (
            <option value="">
              {locationsFailed
                ? t("shortage.locationsFailed")
                : t("shortage.noLocations")}
            </option>
          ) : (
            locationId === "" && (
              <option value="">{t("shortage.locationPlaceholder")}</option>
            )
          )}
          {locations.map((location) => (
            <option key={location.id} value={location.id}>
              {location.name}
            </option>
          ))}
        </NativeSelect>

        <div className="space-y-2">
          {remaining.map((item) => (
            <StockEntryRow
              key={item.child_template_id}
              item={item}
              row={rows[item.child_template_id] ?? EMPTY_ROW}
              currency={currency}
              language={i18n.language}
              onChange={(row) =>
                setRows((prev) => ({ ...prev, [item.child_template_id]: row }))
              }
            />
          ))}
        </div>
      </SheetBody>
      <SheetFooter className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {t("common:actions.cancel")}
        </Button>
        <Button
          onClick={() => void save()}
          disabled={
            addStock.isPending ||
            locationsFailed ||
            locationId === "" ||
            hasNegativePaid ||
            rowsToSave.length === 0
          }
          data-testid="maker-add-stock-save"
        >
          {t("shortage.addStockSave", { saved: rowsToSave.length })}
        </Button>
      </SheetFooter>
    </Sheet>
  );
}

interface StockEntryRowProps {
  item: AvailabilityItem;
  row: StockRow;
  currency: string | undefined;
  language: string;
  onChange: (row: StockRow) => void;
}

/**
 * What the records hold already. Reserved and held goods stand on the shelf
 * too, so they are counted in and named apart from what a batch can take.
 */
function RecordedStock({ item }: { item: AvailabilityItem }) {
  const { t } = useTranslation("maker");
  if (item.recorded === null || item.recorded === undefined) return null;
  const text = (quantity: string | number) => {
    const shown = readableQty(quantity, item.uom_symbol);
    return formatQuantityLocalized(t, shown.qty, shown.symbol);
  };
  const unusable = Number(
    (Number(item.recorded) - Number(item.available)).toFixed(6),
  );
  return (
    <p
      className="text-xs text-on-muted tabular-nums"
      data-testid="maker-add-stock-recorded"
    >
      {t("shortage.recorded", { quantity: text(item.recorded) })}
      {unusable > 0 &&
        ` · ${t("shortage.recordedUnusable", { quantity: text(unusable) })}`}
    </p>
  );
}

/**
 * One ingredient's entry: what is recorded and what is short, the quantity to
 * add and what it cost, and the price of one unit worked out from them.
 */
function StockEntryRow({
  item,
  row,
  currency,
  language,
  onChange,
}: StockEntryRowProps) {
  const { t } = useTranslation("maker");
  const entry = entryOf(item);
  // 18 g of salt, not 0.018 kg or one piece. The price is per the unit the
  // shelf counts in.
  const short = readableQty(item.shortage, item.uom_symbol);
  const rate = ratePer(row.paid, entry.stocked(row.quantity));
  // A gram's price reads per kilogram, as a receipt and the stock screens quote
  // it: 6.99 for 1000 g is 6.99 a kilogram, not 0.00699 a gram.
  const coarse = coarserUnitOf(entry.stockUnit);
  const shownRate =
    rate !== null && coarse !== null
      ? String(Number((Number(rate) * coarse.factor).toFixed(6)))
      : rate;
  const paidNegative = negativePaid(row);
  return (
    <div
      className="px-3 py-2 rounded-lg bg-surface-raised/40 border border-border/60 space-y-2"
      data-testid="maker-add-stock-row"
    >
      <div className="flex items-baseline justify-between gap-2">
        {/* The whole name, broken inside a word only where it does not fit: a
            quantity typed against the wrong ingredient is stock in the wrong
            product. */}
        <span className="text-sm text-on min-w-0 [overflow-wrap:anywhere]">
          {item.child_template_name ?? item.child_template_id}
        </span>
        <span className="text-xs text-on-muted shrink-0">
          {t("shortage.missing", {
            quantity: formatQuantityLocalized(t, short.qty, short.symbol),
          })}
        </span>
      </div>
      <RecordedStock item={item} />
      <div className="field-row grid grid-cols-2 gap-2">
        <Input
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          label={t("shortage.quantity")}
          suffix={unitLabel(t, entry.typedUnit)}
          value={row.quantity}
          onChange={(e) => onChange({ ...row, quantity: e.target.value })}
          data-testid="maker-add-stock-quantity"
        />
        <Input
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          label={t("shortage.paid")}
          suffix={currencySymbol(currency, language)}
          error={paidNegative ? t("shortage.paidNegative") : undefined}
          value={row.paid}
          onChange={(e) => onChange({ ...row, paid: e.target.value })}
          data-testid="maker-add-stock-paid"
        />
      </div>
      {/* Keeps its height with no price yet, or the centred sheet moves under
          the pointer as rows grow a line. */}
      <div className="min-h-4">
        {shownRate !== null && (
          <p
            className="text-xs text-on-muted tabular-nums"
            data-testid="maker-add-stock-rate"
          >
            {t("shortage.rate", {
              price: formatUnitPrice(shownRate, currency, language),
              unit: unitLabel(t, coarse?.symbol ?? entry.stockUnit),
            })}
          </p>
        )}
      </div>
    </div>
  );
}
