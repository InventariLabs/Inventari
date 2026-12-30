/**
 * The things a new booking is put together from: what the catalogue lists for a
 * window, the lines chosen from it, and what the server is asked about them.
 */
import type {
  Booking,
  BookingLineIn,
  Catalogue,
  CatalogueEntry,
  CatalogueUnit,
} from "../api/rentals";
import type { RequestDetail } from "../api/customerPage";
import { unitNames } from "./unit";

export type LineDraft = {
  key: number;
  kind: "model" | "asset" | "kit";
  model: string;
  itemId: string;
  kitId: string;
  quantity: number;
  /** What to call it where the catalogue does not list it. */
  name?: string;
};

/** One thing that can be taken: a model, a kit or one particular unit. */
export type Thing = {
  id: string;
  kind: LineDraft["kind"];
  model: string;
  itemId: string;
  kitId: string;
  name: string;
  /** What tells a unit from its neighbours, or what a kit holds. */
  detail?: string | null;
  imageUrl?: string | null;
  free: number;
  total: number;
  freeFrom?: string | null;
  price?: string | null;
  categoryIds: string[];
};

let nextKey = 1;

export function lineId(line: Omit<LineDraft, "key" | "quantity">): string {
  if (line.kind === "model") return `model:${line.model}`;
  if (line.kind === "kit") return `kit:${line.kitId}`;
  return `asset:${line.itemId}`;
}

export function lineFor(thing: Thing): LineDraft {
  const { kind, model, itemId, kitId, name } = thing;
  return {
    key: nextKey++,
    kind,
    model,
    itemId,
    kitId,
    name,
    quantity: 1,
  };
}

const NOTHING = { model: "", itemId: "", kitId: "" };

type Names = ReturnType<typeof unitNames>;

function entryThing(entry: CatalogueEntry, names: Names): Thing {
  const unit = entry.kind === "unit" ? entry.units[0] : undefined;
  if (unit) return unitThing(entry, unit, names);
  const kind = entry.kind === "kit" ? "kit" : "model";
  const model = entry.model ?? "";
  const kitId = entry.kit_id ?? "";
  return {
    ...NOTHING,
    id: lineId({ kind, model, itemId: "", kitId }),
    kind,
    model,
    kitId,
    name: entry.name,
    detail: entry.summary,
    imageUrl: entry.image_url,
    free: entry.free,
    total: entry.total,
    freeFrom: entry.free_from,
    price: entry.price,
    categoryIds: entry.category_ids,
  };
}

function unitThing(
  entry: CatalogueEntry,
  unit: CatalogueUnit,
  names: Names,
): Thing {
  return {
    ...NOTHING,
    id: `asset:${unit.id}`,
    kind: "asset",
    model: entry.model ?? "",
    itemId: unit.id,
    name: unit.name,
    detail: names.identifier(unit.id, unit),
    imageUrl: unit.image_url ?? entry.image_url,
    free: unit.free ? 1 : 0,
    total: 1,
    freeFrom: unit.free_from,
    price: unit.price,
    categoryIds: entry.category_ids,
  };
}

/** The catalogue as things: its tiles, and every unit a search may name. */
export type Shelf = {
  entries: { entry: CatalogueEntry; thing: Thing }[];
  byId: Map<string, Thing>;
};

export function shelfOf(catalogue: Catalogue | undefined): Shelf {
  const listed = catalogue?.entries ?? [];
  const names = unitNames(listed.flatMap((entry) => entry.units));
  const entries = listed
    .map((entry) => ({ entry, thing: entryThing(entry, names) }))
    .sort((a, b) => a.thing.name.localeCompare(b.thing.name));
  const byId = new Map<string, Thing>();
  for (const { entry, thing } of entries) {
    for (const unit of entry.units) {
      const single = unitThing(entry, unit, names);
      byId.set(single.id, single);
    }
    byId.set(thing.id, thing);
  }
  return { entries, byId };
}

const folded = (text: string | null | undefined) =>
  (text ?? "").trim().toLocaleLowerCase();

const codesOf = (unit: CatalogueUnit) =>
  [unit.serial_number, unit.asset_tag, unit.barcode, unit.label_code].map(
    folded,
  );

/** The one thing a scanned or typed code names exactly. */
export function thingByCode(shelf: Shelf, code: string): Thing | undefined {
  const wanted = folded(code);
  if (!wanted) return undefined;
  for (const { entry, thing } of shelf.entries) {
    if (folded(entry.code) === wanted) return thing;
    const unit = entry.units.find((one) => codesOf(one).includes(wanted));
    if (unit) return shelf.byId.get(`asset:${unit.id}`);
  }
  return undefined;
}

export const ALL_TAB = "all";
export const KITS_TAB = "kits";

function inTab(entry: CatalogueEntry, tab: string): boolean {
  if (tab === ALL_TAB) return true;
  if (tab === KITS_TAB) return entry.kind === "kit";
  return entry.category_ids.includes(tab);
}

/** The things one entry answers a search with: itself, or units of it. */
function found(
  shelf: Shelf,
  entry: CatalogueEntry,
  thing: Thing,
  wanted: string,
): Thing[] {
  const named = [entry.name, entry.code, entry.summary].some((text) =>
    folded(text).includes(wanted),
  );
  // A unit is named after its model more often than not, so its name is only
  // searched where the model's did not already answer.
  const units =
    entry.kind === "unit"
      ? []
      : entry.units.filter(
          (unit) =>
            codesOf(unit).some((code) => code.includes(wanted)) ||
            (!named && folded(unit.name).includes(wanted)),
        );
  const singles = units.map((unit) => shelf.byId.get(`asset:${unit.id}`)!);
  const itself =
    named ||
    (entry.kind === "unit" &&
      entry.units.some((unit) =>
        codesOf(unit).some((code) => code.includes(wanted)),
      ));
  return itself ? [thing, ...singles] : singles;
}

/**
 * The tiles to draw. Without a search a unit chosen by its label stands first, so
 * it can be taken off again.
 */
export function shownThings(
  shelf: Shelf,
  search: string,
  tab: string,
  chosen: LineDraft[],
): Thing[] {
  const wanted = folded(search);
  const inside = shelf.entries.filter(({ entry }) => inTab(entry, tab));
  if (wanted) {
    return inside.flatMap(({ entry, thing }) =>
      found(shelf, entry, thing, wanted),
    );
  }
  const tiles = inside.map(({ thing }) => thing);
  const listed = new Set(tiles.map((thing) => thing.id));
  const picked =
    tab === ALL_TAB
      ? chosen.flatMap((line) => {
          const thing = shelf.byId.get(lineId(line));
          return thing && !listed.has(thing.id) ? [thing] : [];
        })
      : [];
  return [...picked, ...tiles];
}

/** How many of a thing the lines may hold at most. */
export function mostOf(shelf: Shelf, thing: Thing, lines: LineDraft[]): number {
  if (thing.kind === "kit" || !thing.model) return thing.free;
  // A model's free count is shared by the units picked from it by their label.
  const pool = shelf.byId.get(`model:${thing.model}`)?.free ?? 0;
  const others = lines
    .filter((line) => lineId(line) !== thing.id)
    .reduce((taken, line) => {
      if (line.kind === "model" && line.model === thing.model) {
        return taken + line.quantity;
      }
      const unit =
        line.kind === "asset" ? shelf.byId.get(lineId(line)) : undefined;
      return unit?.model === thing.model ? taken + 1 : taken;
    }, 0);
  const left = Math.max(0, pool - others);
  return thing.kind === "asset" ? Math.min(left, thing.free) : left;
}

type Requested = { key: number; payload: BookingLineIn };

/**
 * What the lines ask the API for, one entry per line it answers about: a kit
 * taken twice is two lines.
 */
export function payloadOf(lines: LineDraft[]): Requested[] {
  return lines.flatMap((line): Requested[] => {
    const { key, kind, model, itemId, kitId, quantity } = line;
    if (kind === "model") {
      return [{ key, payload: { model, quantity } }];
    }
    if (kind === "asset") {
      return [{ key, payload: { item_id: itemId, quantity: 1 } }];
    }
    return Array.from({ length: quantity }, () => ({
      key,
      payload: { kit_id: kitId, quantity: 1 },
    }));
  });
}

/**
 * A booking's lines as drafts: a kit's member lines collapse back into one kit
 * line, counted by how often its first member stands there.
 */
export function linesOf(booking: Pick<Booking, "lines">): LineDraft[] {
  const result: LineDraft[] = [];
  const kits = new Map<string, { draft: LineDraft; first: string }>();
  for (const line of booking.lines) {
    const member = `${line.model ?? ""}/${line.item_id ?? ""}`;
    if (line.kit_id) {
      const kit = kits.get(line.kit_id);
      if (kit) {
        if (kit.first === member) kit.draft.quantity += 1;
        continue;
      }
      const draft: LineDraft = {
        ...NOTHING,
        key: nextKey++,
        kind: "kit",
        kitId: line.kit_id,
        name: line.kit_name ?? "",
        quantity: 1,
      };
      kits.set(line.kit_id, { draft, first: member });
      result.push(draft);
    } else if (line.item_id) {
      result.push({
        ...NOTHING,
        key: nextKey++,
        kind: "asset",
        itemId: line.item_id,
        name: line.units?.[0]?.item_name ?? line.model ?? "",
        quantity: 1,
      });
    } else if (line.model) {
      result.push({
        ...NOTHING,
        key: nextKey++,
        kind: "model",
        model: line.model,
        name: line.model,
        quantity: line.quantity,
      });
    }
  }
  return result;
}

/**
 * A request's lines as drafts. A thing that has left the register has nothing to
 * book and is left out; the hint above the form still names it.
 */
export function linesAsked(request: Pick<RequestDetail, "lines">): LineDraft[] {
  return request.lines.flatMap(({ name, model, item_id, quantity }) => {
    if (!item_id && !model) return [];
    const thing: Omit<LineDraft, "key"> = item_id
      ? { ...NOTHING, kind: "asset", itemId: item_id, name, quantity: 1 }
      : { ...NOTHING, kind: "model", model: model ?? "", name, quantity };
    return [{ key: nextKey++, ...thing }];
  });
}
