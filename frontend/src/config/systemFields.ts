import type { FieldDefinition } from "@/types";

/**
 * Fields that map to Item model properties. An entry in field_definitions
 * overrides a field's visibility and label; without one these defaults apply.
 */
/**
 * The context tags of the food vertical: storage creation infers 'food'
 * (services/storage_hierarchy_service), while the seeded food categories carry
 * 'cold_storage' and 'dry_goods'. Gate on all of them, or the field vanishes
 * once a seeded category is picked.
 */
const FOOD_CONTEXTS = ["food", "cold_storage", "dry_goods"];

export const SYSTEM_FIELDS: Record<string, Partial<FieldDefinition>> = {
  name: {
    key: "name",
    label: "itemName",
    type: "text",
    required: true,
    visible: true,
    is_custom: false,
    contexts: null,
  },
  quantity: {
    key: "quantity",
    label: "itemQuantity",
    type: "number",
    required: true,
    visible: true,
    is_custom: false,
    contexts: null,
  },
  unit: {
    key: "unit",
    label: "itemUnit",
    type: "select",
    required: false,
    visible: true,
    is_custom: false,
    contexts: null,
    options: [
      "pcs",
      "kg",
      "g",
      "l",
      "ml",
      "pack",
      "can",
      "bottle",
      "box",
      "bag",
    ],
  },
  brand: {
    key: "brand",
    label: "itemBrand",
    type: "text",
    required: false,
    visible: true,
    is_custom: false,
    contexts: null,
  },
  description: {
    key: "description",
    label: "itemDescription",
    type: "textarea",
    required: false,
    visible: true,
    is_custom: false,
    contexts: null,
    placeholder: "placeholders.description",
  },
  category_id: {
    key: "category_id",
    label: "itemCategory",
    type: "select",
    required: false,
    // Visible by default: both the renderer and buildSubmissionPayload read
    // this, so a form that draws the picker also sends the field. Only a
    // category's own field_definitions can hide it.
    visible: true,
    is_custom: false,
    contexts: null,
  },
  expiry_date: {
    key: "expiry_date",
    label: "itemExpiryDate",
    type: "date",
    required: false,
    visible: true,
    is_custom: false,
    contexts: FOOD_CONTEXTS,
    // Shelf life is an interval, not a calendar date. The short jumps are for
    // fresh food with days to live; the long ones land outside the open month
    // grid.
    date_presets: [
      "plus1Day",
      "plus3Days",
      "plus1Week",
      "plus2Weeks",
      "plus1Month",
      "plus6Months",
      "plus1Year",
      "plus3Years",
    ],
  },
  freeze_date: {
    key: "freeze_date",
    label: "table.freezeDate",
    type: "date",
    required: false,
    visible: true,
    is_custom: false,
    contexts: FOOD_CONTEXTS,
    // No shortcuts: things are frozen today or in the last few days, and those
    // dates are already on the open grid.
    date_presets: [],
  },
  shelf_location: {
    key: "shelf_location",
    label: "itemShelfLocation",
    type: "text",
    required: false,
    visible: true,
    is_custom: false,
    contexts: null,
    placeholder: "placeholders.shelf_location",
  },
  weight: {
    key: "weight",
    label: "itemWeightNet",
    type: "number",
    required: false,
    visible: true,
    is_custom: false,
    contexts: FOOD_CONTEXTS,
    placeholder: "placeholders.weight",
  },
  purchase_price: {
    key: "purchase_price",
    label: "fields.purchase_price",
    type: "number",
    required: false,
    visible: true,
    is_custom: false,
    contexts: null,
    placeholder: "placeholders.purchase_price",
  },
  barcode: {
    key: "barcode",
    label: "fields.barcode",
    type: "text",
    required: false,
    // Visible by default: a receiving or picking scan finds the product by this
    // code, and only this form lets a worker enter it. A location that lists
    // the fields it tracks still decides for itself.
    visible: true,
    is_custom: false,
    contexts: null,
    placeholder: "placeholders.barcode",
  },
  sku: {
    key: "sku",
    label: "fields.sku",
    type: "text",
    required: false,
    // Typed here, or numbered by the organization's scheme when left empty. It
    // lives on the product, so a change reaches every record of it.
    visible: true,
    is_custom: false,
    contexts: null,
    placeholder: "placeholders.sku",
  },
  serial_number: {
    key: "serial_number",
    label: "fields.serial_number",
    type: "text",
    required: false,
    visible: true,
    is_custom: false,
    // One physical, uniquely numbered unit: equipment. A food category or a
    // food scan takes the field away.
    contexts: ["equipment"],
    placeholder: "placeholders.serial_number",
  },
};
