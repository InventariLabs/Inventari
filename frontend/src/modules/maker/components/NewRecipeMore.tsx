import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { FoldRow } from "@/module-sdk";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { unitLabel } from "@/lib/i18nHelpers";
import { AllergenChoice } from "@/modules/maker/components/LabelFactsSlot";
import { useMakerSettings } from "@/modules/maker/hooks/useRecipes";
import type {
  MoreDraft,
  useNewRecipeMore,
} from "@/modules/maker/hooks/useNewRecipeMore";
import type { AllergenKey } from "@/modules/maker/lib/allergens";

interface NewRecipeMoreProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: MoreDraft;
  onChange: (patch: Partial<MoreDraft>) => void;
  product: ReturnType<typeof useNewRecipeMore>;
  /** Whether the product is picked yet: two of the fields are its own. */
  picked: boolean;
  unitSymbol: string;
  errors: { days?: string; price?: string };
}

/**
 * The rest of a new recipe, closed until wanted: how long the product keeps,
 * what it sells for and which allergens it holds.
 */
export function NewRecipeMore({
  open,
  onOpenChange,
  draft,
  onChange,
  product,
  picked,
  unitSymbol,
  errors,
}: NewRecipeMoreProps) {
  const { t } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  // What the typed price means is the organization's choice.
  const shop = useMakerSettings().data?.reference_direction === "SAVINGS";
  const unit = unitLabel(t, unitSymbol);
  return (
    <FoldRow
      title={t("newRecipe.more")}
      hint={t(shop ? "newRecipe.moreHintShop" : "newRecipe.moreHint")}
      open={open}
      onOpenChange={onOpenChange}
      data-testid="maker-new-recipe-more"
    >
      <div className="space-y-4 py-3">
        {!picked && (
          <p className="text-sm text-on-muted">
            {t("newRecipe.moreNeedsProduct")}
          </p>
        )}
        <Input
          inputMode="decimal"
          label={t(
            shop ? "detail.cost.shopPrice" : "detail.cost.referencePrice",
          )}
          value={draft.price}
          onChange={(e) => onChange({ price: e.target.value })}
          error={errors.price}
          suffix={currency}
          description={
            unit
              ? t(
                  shop
                    ? "detail.cost.shopPriceHint"
                    : "detail.cost.salePriceHint",
                  { unit },
                )
              : undefined
          }
          wrapperClassName="max-w-xs"
          data-testid="maker-new-recipe-price"
        />
        {picked && (
          <>
            <ShelfLife
              draft={draft}
              onChange={onChange}
              product={product}
              error={errors.days}
            />
            <Allergens draft={draft} onChange={onChange} product={product} />
          </>
        )}
      </div>
    </FoldRow>
  );
}

type PartProps = Pick<NewRecipeMoreProps, "draft" | "onChange" | "product">;

/** How long the product keeps: a field while it may be changed here. */
function ShelfLife({
  draft,
  onChange,
  product,
  error,
}: PartProps & { error?: string }) {
  const { t } = useTranslation("maker");
  // The product form's own words for the field.
  const { t: tItems } = useTranslation("items");
  const { template, stock, storedDays, hasRecords, canEditDays } = product;
  const failed = template.isError ? template : stock.isError ? stock : null;
  if (failed) {
    return (
      <InlineQueryError
        error={failed.error}
        onRetry={() => void failed.refetch()}
      />
    );
  }
  if (!template.data || !stock.data) return null;
  if (canEditDays) {
    return (
      <Input
        inputMode="numeric"
        label={tItems("shelfLife.sealed")}
        suffix={tItems("shelfLife.days")}
        value={draft.days ?? String(storedDays ?? "")}
        onChange={(e) => onChange({ days: e.target.value })}
        error={error}
        wrapperClassName="max-w-xs"
        data-testid="maker-new-recipe-days"
      />
    );
  }
  return (
    <div data-testid="maker-new-recipe-days-read">
      <p className="text-sm text-on">
        {tItems("shelfLife.sealed")}:{" "}
        {storedDays === null
          ? "—"
          : `${storedDays} ${tItems("shelfLife.days")}`}
      </p>
      {hasRecords && (
        <p className="text-xs text-on-muted">{t("newRecipe.keepsElsewhere")}</p>
      )}
    </div>
  );
}

/** What the product itself declares, besides what its ingredients bring. */
function Allergens({ draft, onChange, product }: PartProps) {
  const { t } = useTranslation("maker");
  const { facts } = product;
  if (facts.isError) {
    return (
      <InlineQueryError
        error={facts.error}
        onRetry={() => void facts.refetch()}
      />
    );
  }
  if (!facts.data) return null;
  const ticked = draft.allergens ?? facts.data.allergens ?? [];
  const toggle = (key: AllergenKey) =>
    onChange({
      allergens: ticked.includes(key)
        ? ticked.filter((each) => each !== key)
        : [...ticked, key],
    });
  return (
    <AllergenChoice
      legend={t("labelling.card.ownAllergens")}
      value={ticked}
      disabled={false}
      onToggle={toggle}
    />
  );
}
