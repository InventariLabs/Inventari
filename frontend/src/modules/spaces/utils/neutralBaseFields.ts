import type { LucideIcon } from "lucide-react";
import {
  Barcode,
  Banknote,
  FileText,
  Hash,
  MapPin,
  Package,
  Tag,
  Type,
} from "lucide-react";

/**
 * Base fields common to everything stored in a location. Vertical fields (freeze_date,
 * expiry_date, serial_number, deposit, warranty, …) live on
 * `Category.field_definitions` and are merged when the item form renders, so in a mixed
 * storage jam shows expiry_date and bleach does not.
 */

export const NEUTRAL_BASE_FIELDS_ALWAYS_ON = [
  "name",
  "quantity",
  "unit",
] as const;

export const NEUTRAL_BASE_FIELDS_TOGGLEABLE = [
  "barcode",
  "sku",
  "price",
  "notes",
  "shelf_location",
] as const;

export type NeutralBaseFieldKey =
  | (typeof NEUTRAL_BASE_FIELDS_ALWAYS_ON)[number]
  | (typeof NEUTRAL_BASE_FIELDS_TOGGLEABLE)[number];

export const NEUTRAL_BASE_FIELD_ICONS: Record<NeutralBaseFieldKey, LucideIcon> =
  {
    name: Type,
    quantity: Hash,
    unit: Package,
    barcode: Barcode,
    sku: Tag,
    price: Banknote,
    notes: FileText,
    shelf_location: MapPin,
  };

/** Label keys under `locations:fieldLabels.*`, the same as the field keys. */
export const NEUTRAL_BASE_FIELD_LABEL_KEYS: Record<
  NeutralBaseFieldKey,
  string
> = {
  name: "name",
  quantity: "quantity",
  unit: "unit",
  barcode: "barcode",
  sku: "sku",
  price: "price",
  notes: "notes",
  shelf_location: "shelf_location",
};

/**
 * The toggleable base fields. The argument is ignored, since storage is
 * vertical-agnostic; pass `undefined`.
 */
export function getNeutralBaseFields(
  _contextTag?: string | null,
): readonly NeutralBaseFieldKey[] {
  return NEUTRAL_BASE_FIELDS_TOGGLEABLE;
}
