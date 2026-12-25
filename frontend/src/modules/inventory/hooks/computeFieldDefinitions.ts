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
  // The categories endpoints answer CategoryDTO; its field_definitions are
  // typed as open dicts on the wire, so the renderer narrows them once,
  // inside computeFieldDefinitions.
  selectedCategory: CategoryDTO | undefined;
  selectedStorage: StorageLocationSummary | undefined;
  /** Name of the selected UoM's category ("Weight", "Volume", "Count", …),
   * resolved from `uom_id`. `null` when no unit is picked yet. */
  uomCategoryName: string | null;
  /** The stats module's "Show inventory value" switch
   * (`useShowInventoryValue`). Off, the form offers the purchase price only
   * where the location tracks Price — see the rule below. Left out, the field
   * is offered. */
  showInventoryValue?: boolean;
  /** The food database recognised the barcode (`metadata.off_enriched`).
   * Stands in for the category's context while none is chosen, so a scanned
   * jar is treated as food before anybody picks a category. */
  scannedAsFood?: boolean;
  /** The context the organization's product profile gives a category that
   * carries none of its own — a category the user made. */
  profileContext?: string;
  /** Whether the organization works as an equipment and warehouse business,
   * by profile or by its one focused module. Only the new-product quantity
   * rule follows this; the category context still follows the profile. */
  warehouseWorkspace?: boolean;
  /** Whether this is the new-product form. An existing record keeps its
   * amount required: only a catalogue being stocked from scratch can leave
   * the field empty and mean zero. Defaults to an edit. */
  isCreate?: boolean;
  /** The form asks every new product's price, stock value shown or not. */
  asksPrice?: boolean;
}

// A chosen category speaks for itself; one with no context of its own (made
// by the user) takes the profile's. Only with none chosen does a food scan
// stand in for the context.
function contextOf(
  category: CategoryDTO | undefined,
  scannedAsFood: boolean,
  profileContext: string | undefined,
): string | null | undefined {
  if (category) return category.context_tag ?? profileContext;
  return scannedAsFood ? "food" : undefined;
}

/**
 * What a tracked field names on the product, where the two vocabularies do
 * not say a field in the same words.
 *
 * A location's tracked-field toggles call the product's description "Notes"
 * and its purchase price "Price" (the keys `neutralBaseFields.ts` stores in
 * the location's `context_schema`), while the product form and the item know
 * those fields as `description` and `purchase_price` (`systemFields.ts`).
 * Product code and Shelf / position already carry the product's own key.
 *
 * Both spellings are taken for the same field, so a schema that stores the
 * product's key keeps working — matching the tracked keys straight against
 * the system keys hid the description and the price of every location that
 * turned those toggles on.
 */
const TRACKED_FIELD_ALIASES: Record<string, string> = {
  notes: "description",
  price: "purchase_price",
};

/**
 * The product fields a location asks for: its own tracked-field toggles and
 * those a level above sets, in the product form's words.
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
  // The category's field definitions cross the wire as open dicts (the DTO
  // types the list loosely); the entries are the shared FieldDefinition
  // shape, so they are narrowed here — the one place that reads them.
  const categoryFields = (selectedCategory?.field_definitions ??
    []) as FieldDefinition[];

  const categoryContext = contextOf(
    selectedCategory,
    scannedAsFood,
    profileContext,
  );

  // A field set on a level above — a rack, a warehouse — applies here as if
  // the location set it itself: the tracked keys join its own, and the
  // custom fields follow its own, which win a clash with an inherited one.
  // The tracked keys arrive in the storage screens' words ("Notes", "Price")
  // and are translated to the product's field keys where the schema is read
  // as the list of visible fields.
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
      // A definition with no type is a module's visibility flag for a
      // built-in column (its label names the column for API clients only),
      // so the system field keeps its own, translated label.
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

    // The "Show inventory value" switch decides aggregated stock value, not
    // the price of one product. Off (the home profile presets it so), the
    // form does not offer the price on its own, which keeps a home form
    // short; a location that tracks Price — itself or on a level above —
    // asks for it, and then the storage block above has the say.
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
      // A warehouse catalogues goods before they arrive: an empty amount on
      // a new product is zero stock, not a missing answer. Editing a record
      // still asks for its amount — an empty field there saved as 0 and
      // wiped the stock the record already held.
      fieldDef.required = false;
    }

    if (key === "weight") {
      // A continuous unit means the quantity already carries the weight or
      // volume, so there is nothing left for a separate weight field to hold.
      // The quantity keeps its own label: saying "weight" there would name
      // the stock amount with the word the field below uses for one unit.
      if (isContinuousUomCategory(uomCategoryName)) {
        fieldDef.visible = false;
      } else {
        // The card describes one counted unit: a piece, or the pack, can,
        // bottle, box or bag the person chose.
        fieldDef.label = "items:itemWeightPerUnit";
        if (isPackageCategory(uomCategoryName)) {
          fieldDef.label = "items:itemWeightPerPackage";
        }
      }
    }

    definedFields.push(fieldDef);
    processedKeys.add(key);
  });

  // The category's list crosses the wire as open dicts and was narrowed
  // above, where it is read.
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
