import { SYSTEM_FIELDS } from "@/config/systemFields";
import {
  isContinuousUomCategory,
  isPackageCategory,
} from "@/modules/shared/hooks/useUoms";
import type {
  CategoryDTO,
  FieldDefinition,
  StorageLocationSummary,
} from "@/types";

interface ComputeContext {
  // CategoryDTO's field_definitions are open dicts on the wire, narrowed once inside
  // computeFieldDefinitions.
  selectedCategory: CategoryDTO | undefined;
  selectedStorage: StorageLocationSummary | undefined;
  /**
   * Category of the selected UoM ("Weight", "Count", …), from `uom_id`; `null` when no
   * unit is picked.
   */
  uomCategoryName: string | null;
  /**
   * The stats module's "Show inventory value" switch. Off, the price is offered only
   * where the location tracks Price (see below). Omitted, it is offered.
   */
  showInventoryValue?: boolean;
  /**
   * The food database recognised the barcode (`metadata.off_enriched`): stands in for
   * the category's context while none is chosen.
   */
  scannedAsFood?: boolean;
  /** The product profile's context, for a category with none of its own (user-made). */
  profileContext?: string;
  /**
   * Equipment or warehouse business, by profile or one focused module. Only the
   * new-product quantity rule follows it; the category context still follows the
   * profile.
   */
  warehouseWorkspace?: boolean;
  /**
   * New-product form. An existing record keeps its amount required; only new stocking
   * may leave it empty as zero. Defaults to edit.
   */
  isCreate?: boolean;
  /** The form asks every new product's price, stock value shown or not. */
  asksPrice?: boolean;
}

// A chosen category's own context wins, else the profile's. A food scan stands in only
// with no category chosen.
function contextOf(
  category: CategoryDTO | undefined,
  scannedAsFood: boolean,
  profileContext: string | undefined,
): string | null | undefined {
  if (category) return category.context_tag ?? profileContext;
  return scannedAsFood ? "food" : undefined;
}

/**
 * Location tracked-field toggles say "Notes" and "Price" (`neutralBaseFields.ts`,
 * stored in `context_schema`) for the product's `description` and `purchase_price`
 * (`systemFields.ts`). Both spellings are accepted, so a schema storing the product's
 * key keeps working.
 */
const TRACKED_FIELD_ALIASES: Record<string, string> = {
  notes: "description",
  price: "purchase_price",
};

/**
 * The product fields a location tracks, its own and inherited, in the product form's
 * words.
 */
export function trackedFieldKeys(
  location: StorageLocationSummary | undefined,
): string[] {
  return [
    ...(location?.context_schema ?? []),
    ...(location?.inherited_context_schema ?? []).map((field) => field.key),
  ].map((key) => TRACKED_FIELD_ALIASES[key] ?? key);
}

/** Whether a location asks for the product's purchase price — itself or on
 *  a level above. */
export function locationTracksPrice(
  location: StorageLocationSummary | undefined,
): boolean {
  return trackedFieldKeys(location).includes("purchase_price");
}

export function computeFieldDefinitions({
  selectedCategory,
  selectedStorage,
  uomCategoryName,
  showInventoryValue = true,
  scannedAsFood = false,
  profileContext,
  warehouseWorkspace = false,
  isCreate = false,
  asksPrice = false,
}: ComputeContext): FieldDefinition[] {
  const definedFields: FieldDefinition[] = [];
  const processedKeys = new Set<string>();
  // The DTO types field definitions loosely; narrowed here, the one place that reads
  // them.
  const categoryFields = (selectedCategory?.field_definitions ??
    []) as FieldDefinition[];

  const categoryContext = contextOf(
    selectedCategory,
    scannedAsFood,
    profileContext,
  );

  // Fields set on a level above (rack, warehouse) apply as if set here: tracked keys
  // join, custom fields follow the location's own, which win a clash. Tracked keys
  // arrive as "Notes"/"Price" and are translated where the schema lists visible fields.
  const storageSchema = trackedFieldKeys(selectedStorage);
  const storageFields: FieldDefinition[] = [
    ...(selectedStorage?.field_definitions ?? []),
    ...(selectedStorage?.inherited_field_definitions ?? []).map(
      ({ from_id: _fromId, from_name: _fromName, ...f }) => f,
    ),
  ];

  Object.entries(SYSTEM_FIELDS).forEach(([key, sysConfig]) => {
    let fieldDef: FieldDefinition = { ...sysConfig } as FieldDefinition;

    const categoryOverride = categoryFields.find((f) => f.key === key);

    if (categoryOverride) {
      // A definition without a type is a module's visibility flag for a built-in column
      // (its label is for API clients), so the system field keeps its translated label.
      fieldDef = {
        ...fieldDef,
        ...categoryOverride,
        ...(categoryOverride.type ? {} : { label: fieldDef.label }),
      };
    }

    if (categoryContext && sysConfig.contexts) {
      if (!sysConfig.contexts.includes(categoryContext)) {
        fieldDef.visible = false;
      }
    }

    if (storageSchema.length > 0) {
      const alwaysVisible = ["name", "location_id", "quantity"];

      if (alwaysVisible.includes(key)) {
        fieldDef.visible = true;
      } else {
        if (categoryOverride && categoryOverride.visible !== undefined) {
          fieldDef.visible = categoryOverride.visible;
        } else {
          fieldDef.visible = storageSchema.includes(key);
        }
      }
    }

    // The value switch governs aggregated value, not one product's price. Off (home
    // preset), the price is not offered on its own, but a location tracking Price
    // (inherited too) still asks for it.
    if (
      !showInventoryValue &&
      key === "purchase_price" &&
      !storageSchema.includes(key)
    ) {
      fieldDef.visible = false;
    }
    // A home's new product is asked what it cost, whatever the place tracks.
    if (asksPrice && key === "purchase_price") fieldDef.visible = true;

    if (key === "quantity" && warehouseWorkspace && isCreate) {
      // A warehouse catalogues goods before they arrive: an empty amount on a new
      // product is zero. An edit still requires it, as an empty field saved as 0 and
      // wiped the stock.
      fieldDef.required = false;
    }

    if (key === "weight") {
      // A continuous unit's quantity already carries the weight or volume, so no
      // separate weight field. Quantity keeps its own label, as "weight" names one
      // unit's below.
      if (isContinuousUomCategory(uomCategoryName)) {
        fieldDef.visible = false;
      } else {
        // The card describes one counted unit: a piece or a package.
        fieldDef.label = "items:itemWeightPerUnit";
        if (isPackageCategory(uomCategoryName)) {
          fieldDef.label = "items:itemWeightPerPackage";
        }
      }
    }

    definedFields.push(fieldDef);
    processedKeys.add(key);
  });

  [...categoryFields, ...storageFields].forEach((f) => {
    if (!processedKeys.has(f.key)) {
      const isSystem = Object.keys(SYSTEM_FIELDS).includes(f.key);
      definedFields.push({
        ...f,
        is_custom: !isSystem,
      });
      processedKeys.add(f.key);
    }
  });

  return definedFields;
}
