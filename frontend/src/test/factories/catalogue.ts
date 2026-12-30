/** What the catalogue of one booking window answers. */
import type { components } from "@/types/api-generated";

type Catalogue = components["schemas"]["CatalogueResponse"];
type CatalogueEntry = components["schemas"]["CatalogueEntry"];
type CatalogueUnit = components["schemas"]["CatalogueUnit"];

export function unit(
  id: string,
  name: string,
  patch: Partial<CatalogueUnit> = {},
): CatalogueUnit {
  return {
    id,
    name,
    serial_number: null,
    asset_tag: null,
    barcode: null,
    label_code: null,
    image_url: null,
    free: true,
    free_from: null,
    price: null,
    ...patch,
  };
}

function entry(
  patch: Partial<CatalogueEntry> & Pick<CatalogueEntry, "kind" | "name">,
): CatalogueEntry {
  return {
    model: null,
    kit_id: null,
    code: null,
    summary: null,
    category_ids: [],
    image_url: null,
    total: 1,
    free: 1,
    free_from: null,
    price: null,
    units: [],
    ...patch,
  };
}

export function modelEntry(
  model: string,
  units: CatalogueUnit[],
  patch: Partial<CatalogueEntry> = {},
): CatalogueEntry {
  const free = units.filter((one) => one.free).length;
  return entry({
    kind: "model",
    name: model,
    model,
    total: units.length,
    free,
    units,
    ...patch,
  });
}

export function kitEntry(
  id: string,
  name: string,
  patch: Partial<CatalogueEntry> = {},
): CatalogueEntry {
  return entry({ kind: "kit", name, kit_id: id, ...patch });
}

export function catalogueOf(
  entries: CatalogueEntry[],
  patch: Partial<Catalogue> = {},
): Catalogue {
  return { currency: null, categories: [], entries, ...patch };
}
