import { describe, expect, it } from "vitest";

import deCommon from "@/i18n/locales/de/common.json";
import enCommon from "@/i18n/locales/en/common.json";
import esCommon from "@/i18n/locales/es/common.json";
import frCommon from "@/i18n/locales/fr/common.json";
import plCommon from "@/i18n/locales/pl/common.json";
import ptCommon from "@/i18n/locales/pt/common.json";
import plApprovals from "@/modules/approvals/i18n/pl.json";
import plEquipment from "@/modules/equipment/i18n/pl.json";
import plWarehouse from "@/modules/warehouse/i18n/pl.json";
import plLocations from "@/i18n/locales/pl/locations.json";
import deItems from "@/i18n/locales/de/items.json";
import enItems from "@/i18n/locales/en/items.json";
import esItems from "@/i18n/locales/es/items.json";
import frItems from "@/i18n/locales/fr/items.json";
import plItems from "@/i18n/locales/pl/items.json";
import ptItems from "@/i18n/locales/pt/items.json";
import plModules from "@/i18n/locales/pl/modules.json";
import plPartners from "@/modules/partners/i18n/pl.json";
import plRecipes from "@/modules/recipes/i18n/pl.json";
import plRentals from "@/modules/rentals/i18n/pl.json";
import deStockTakes from "@/modules/stock_takes/i18n/de.json";
import enStockTakes from "@/modules/stock_takes/i18n/en.json";
import esStockTakes from "@/modules/stock_takes/i18n/es.json";
import frStockTakes from "@/modules/stock_takes/i18n/fr.json";
import plStockTakes from "@/modules/stock_takes/i18n/pl.json";
import ptStockTakes from "@/modules/stock_takes/i18n/pt.json";
import { buildVolumeUnits } from "@/test/factories/uom";
import type { TranslateFn } from "@/types/i18n";
import {
  auditChanges,
  withoutRepeatedFields,
  auditFieldLabel,
  auditFieldTitles,
  bufferRuleTitle,
  formatAuditValue,
  snapshotIdentity,
} from "./auditChanges";

const t = ((key: string, opts?: { defaultValue?: string }) => {
  const names: Record<string, string> = {
    "settings.audit.fields.quantity": "Quantity",
    "settings.audit.fields.uom_id": "Unit",
    "settings.audit.fields.meta_data": "Additional data",
  };
  return names[key] ?? opts?.defaultValue ?? key;
}) as unknown as Parameters<typeof auditFieldLabel>[1];

describe("auditFieldLabel", () => {
  it("names the shelf as the product form does", () => {
    const named = ((key: string, opts?: { defaultValue?: string }) =>
      ({
        "items:itemShelfLocation": "Shelf Location",
        "settings.audit.fields.shelf_location": "Shelf / position",
      })[key] ??
      opts?.defaultValue ??
      key) as unknown as Parameters<typeof auditFieldLabel>[1];

    expect(auditFieldLabel("shelf_location", named)).toBe("Shelf Location");
  });

  it("titles the units a return brought back in every language", () => {
    // A rental return records what came back under `units`; a catalogue that
    // does not name the key leaves the journal line reading `units:`.
    for (const catalog of [
      enCommon,
      plCommon,
      deCommon,
      frCommon,
      esCommon,
      ptCommon,
    ]) {
      expect(auditFieldLabel("units", catalogueT(catalog))).not.toBe("units");
    }
  });
});

describe("auditFieldTitles", () => {
  const real = ((key: string, opts?: { defaultValue?: string }) => {
    let node: unknown = enCommon;
    for (const part of key.split(".")) {
      node = (node as Record<string, unknown> | undefined)?.[part];
    }
    return typeof node === "string" ? node : (opts?.defaultValue ?? key);
  }) as unknown as Parameters<typeof auditFieldLabel>[1];

  it("counts a recipe's lines as ingredients and a document's as plain lines", () => {
    const recipe = auditFieldTitles("maker_recipe");
    const document = auditFieldTitles("document");

    expect(auditFieldLabel("lines", real, recipe)).toBe("Ingredient lines");
    expect(auditFieldLabel("lines", real, document)).toBe("Lines");
    expect(
      auditFieldLabel("lines", real, auditFieldTitles("purchase_order")),
    ).toBe("Lines");
  });

  it("keeps the titles a module gave its own settings", () => {
    const titles = auditFieldTitles("module", { limit: "mod:limit" });

    expect(titles).toMatchObject({ limit: "mod:limit" });
  });
});

describe("auditChanges equipment status", () => {
  it("reads the status sentinel as the absence it names", () => {
    // Rows written before the writers stopped recording UNKNOWN still
    // carry the literal; the journal line reads it as the dash the rest
    // of the app shows for a value that is not there.
    const changes = auditChanges(
      {
        before: { equipment_status: "UNKNOWN" },
        after: { equipment_status: "RETIRED" },
      },
      "UPDATE",
    );

    expect(changes).toEqual([
      { path: "equipment_status", from: "—", to: "RETIRED" },
    ]);
    expect(JSON.stringify(changes)).not.toContain("UNKNOWN");
  });
});

describe("auditChanges approval entries", () => {
  it("leads a decision with the decision and who took it, not the target", () => {
    // The row read "Stage order: 1 / Stages: 1" with the decision behind
    // "Show the whole change" and the target printed as JSON — which the
    // Target column already names by its number.
    const changes = auditChanges(
      {
        decision: "APPROVED",
        decided_by: "Piotr Kowalski",
        stage_order: 1,
        total_stages: 1,
        new_status: "APPROVED",
        approves: {
          type: "equipment_checkout",
          id: "6f1c1d1e-0000-4000-8000-000000000001",
          number: "Family laptop",
        },
      },
      "UPDATE",
    );

    expect(changes.slice(0, 2).map((change) => change.path)).toEqual([
      "decision",
      "decided_by",
    ]);
    expect(changes[1]?.to).toBe("Piotr Kowalski");
    expect(changes.map((change) => change.path)).not.toContain("approves");
  });

  it("names a workflow's new approver on the stage that changed", () => {
    const changes = auditChanges(
      {
        name: "approvals",
        subject: "workflow:equipment_checkout",
        before: { stages: { "1": { label: "Piotr", approvers: [] } } },
        after: {
          stages: { "1": { label: "Piotr", approvers: ["Piotr Kowalski"] } },
        },
      },
      "UPDATE",
    );

    expect(changes).toContainEqual({
      path: "stages.1.approvers",
      from: "—",
      to: "Piotr Kowalski",
    });
  });
});

describe("auditChanges value dictionaries", () => {
  // One event, one vocabulary. The item screen's history read `Dostępny →
  // Wycofany` while the organization journal read `AVAILABLE → RETIRED` for
  // the same change — two screens, two dictionaries, one status. The reader
  // goes through the dictionaries the owning screens ship, not a copy.
  const screenT = namespacedT({
    common: plCommon,
    equipment: plEquipment,
    warehouse: plWarehouse,
    partners: plPartners,
    stock_takes: plStockTakes,
  }) as never;

  it("reads a built-in level the way the roles screen reads it", () => {
    const changes = auditChanges(
      { before: { role: "manager" }, after: { role: "user" } },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "role", from: "Menedżer", to: "Użytkownik" },
    ]);
  });

  it("reads a print layout by the name the settings screen offers", () => {
    const changes = auditChanges(
      {
        before: { print_template: "standard" },
        after: { print_template: "pl_pz" },
      },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      {
        path: "print_template",
        from: plWarehouse.profile.layoutStandard,
        to: plWarehouse.profile.layoutPlPz,
      },
    ]);
    expect(changes[0]?.to).not.toContain("pl_pz");
  });

  it("reads an equipment status through the dictionary the asset screen owns", () => {
    const changes = auditChanges(
      {
        before: { equipment_status: "AVAILABLE" },
        after: { equipment_status: "RETIRED" },
      },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "equipment_status", from: "Dostępny", to: "Wycofany" },
    ]);
  });

  it("reads the reason of a counted difference in the counting screen's words", () => {
    const changes = auditChanges(
      {
        before: { discrepancy_code: null },
        after: { discrepancy_code: "DAMAGE" },
      },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      {
        path: "discrepancy_code",
        from: "—",
        to: plStockTakes.reasons.discrepancy.codes.DAMAGE,
      },
    ]);
  });

  it("reads the condition an asset came back in as the return dialog words it", () => {
    const changes = auditChanges(
      { before: { condition: null }, after: { condition: "NEEDS_REPAIR" } },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "condition", from: "—", to: "Wymaga naprawy" },
    ]);
  });

  it("reads a new partner's kind in the partners screen's words", () => {
    const changes = auditChanges(
      { name: "Kawa-Hurt", type: "SUPPLIER" },
      "CREATE",
      undefined,
      screenT,
    );

    expect(changes).toContainEqual({
      path: "type",
      from: null,
      to: plPartners.types.SUPPLIER,
    });
    expect(JSON.stringify(changes)).not.toContain("SUPPLIER");
  });

  it("still reads a document's type through the journal's own words", () => {
    const changes = auditChanges(
      { number: "PZ/2026/11/0001", type: "IN" },
      "CREATE",
      undefined,
      screenT,
    );

    expect(changes).toContainEqual({
      path: "type",
      from: null,
      to: plCommon.settings.audit.values.IN,
    });
  });

  it("reads an adjustment's type as the word the register uses", () => {
    const changes = auditChanges(
      { number: "ADJ/2026/003", type: "ADJUSTMENT" },
      "CREATE",
      undefined,
      screenT,
    );

    expect(changes).toContainEqual({
      path: "type",
      from: null,
      to: plCommon.settings.audit.values.ADJUSTMENT,
    });
    expect(JSON.stringify(changes)).not.toContain("ADJUSTMENT");
  });

  it("names the person a task was given to, not their id", () => {
    const changes = auditChanges(
      {
        number: "PZ/2026/11/0001",
        assignee_id: "6b1f0c2e-0000",
        assignee_name: "Kamil Nowak",
      },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "assignee_id", from: null, to: "Kamil Nowak" },
    ]);
  });

  it("writes the unit a product template recorded in the interface language", () => {
    // The shape the template writer produces: the id, and the unit's symbol
    // beside it as `uom_name`.
    const changes = auditChanges(
      { name: "Soy candle", uom_id: "16282d80-0000", uom_name: "pcs" },
      "CREATE",
      undefined,
      screenT,
    );

    expect(changes).toContainEqual({ path: "uom_id", from: null, to: "szt." });
    expect(JSON.stringify(changes)).not.toContain("pcs");
  });

  it("keeps the symbol of a unit nobody translated", () => {
    const changes = auditChanges(
      { name: "Soy candle", uom_id: "16282d80-0000", uom_name: "tul" },
      "CREATE",
      undefined,
      screenT,
    );

    expect(changes).toContainEqual({ path: "uom_id", from: null, to: "tul" });
  });

  it("words a restore's deletion reason the way the archive does", () => {
    const changes = auditChanges(
      {
        before: { deletion_reason: "TEST_DATA" },
        after: { deletion_reason: null },
      },
      "RESTORE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      {
        path: "deletion_reason",
        from: null,
        to: plCommon.settings.audit.reasons.TEST_DATA,
      },
    ]);
  });

  it("leaves the deletion mark to the restore's own badge", () => {
    const changes = auditChanges(
      {
        before: { is_deleted: true, name: "Ladder" },
        after: { is_deleted: false, name: "Ladder" },
      },
      "RESTORE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([]);
  });

  it("keeps a code no dictionary carries as the record wrote it", () => {
    const changes = auditChanges(
      {
        before: { equipment_status: "BORROWED BY ANNA" },
        after: { equipment_status: "RETIRED" },
      },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "equipment_status", from: "BORROWED BY ANNA", to: "Wycofany" },
    ]);
  });

  it("reads a document type the way the document screens read it", () => {
    // The journal wrote the enum code: "Type: INTERNAL_OUT", "Type:
    // CORRECTION" — words the document screens never show the reader.
    const changes = auditChanges(
      { before: { type: "IN" }, after: { type: "INTERNAL_OUT" } },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      {
        path: "type",
        from: "Przyjęcie (PZ)",
        to: "Rozchód wewnętrzny (RW)",
      },
    ]);
  });

  it("reads an empty value as the dash of a value that is not there", () => {
    // `Opis: abc →` printed nothing where every other row prints `—`.
    const changes = auditChanges(
      { before: { description: "abc" }, after: { description: "" } },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([{ path: "description", from: "abc", to: "—" }]);
  });
});

describe("auditChanges on the persona paths", () => {
  const screenT = namespacedT({
    common: plCommon,
    locations: plLocations,
    items: plItems,
    modules: plModules,
  }) as never;

  it("words a location's usage instead of printing the stored code", () => {
    const changes = auditChanges(
      { before: { usage: "customer" }, after: { usage: "internal" } },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "usage", from: "Wyczerpane", to: "Zwykłe" },
    ]);
  });

  it("names an asset's field by the word its form uses", () => {
    // The page's translator is bound to `common`: a key without a namespace
    // is read there.
    const commonT = ((key: string, opts?: { defaultValue?: string }) =>
      (screenT as unknown as (k: string, o?: unknown) => string)(
        key.includes(":") ? key : `common:${key}`,
        opts,
      )) as unknown as Parameters<typeof auditFieldLabel>[1];
    expect(auditFieldLabel("meta_data.equipment.manufacturer", commonT)).toBe(
      "Producent",
    );
  });

  it("words the module and the document type of a copied layout", () => {
    const changes = auditChanges(
      { module: "equipment", document_type: "CHECKIN" },
      "CREATE",
      undefined,
      screenT,
    );

    expect(changes.map((c) => c.to)).toEqual(["Śledzenie sprzętu", "Zwrot"]);
  });
});

describe("auditChanges select-field options", () => {
  // A seeded select field stores the option as written ("Yes") and the form
  // says it through `items:fieldOptions.<field>.<option>`. The history read
  // the stored word raw, so a Polish reader saw "Yes → No" under a Polish
  // label.
  const itemsT = namespacedT({
    items: {
      fieldOptions: { lactose_free: { No: "Nie", Yes: "Tak" } },
    },
  }) as never;

  it("reads a seeded field's options the way the form says them", () => {
    const changes = auditChanges(
      {
        before: { meta_data: { lactose_free: "No" } },
        after: { meta_data: { lactose_free: "Yes" } },
      },
      "UPDATE",
      undefined,
      itemsT,
    );

    expect(changes).toEqual([
      { path: "meta_data.lactose_free", from: "Nie", to: "Tak" },
    ]);
  });

  it("leaves an option nobody catalogued as the organization wrote it", () => {
    const changes = auditChanges(
      {
        before: { meta_data: { shelf_zone: "Cold" } },
        after: { meta_data: { shelf_zone: "Frozen" } },
      },
      "UPDATE",
      undefined,
      itemsT,
    );

    expect(changes).toEqual([
      { path: "meta_data.shelf_zone", from: "Cold", to: "Frozen" },
    ]);
  });
});

describe("auditChanges scan session journal", () => {
  const screenT = namespacedT({ common: plCommon }) as never;

  it("names the session keys and reads the status in the reader's word", () => {
    const snapshot = {
      number: "OUT/2026/005",
      wms_session_id: "8b1c2f3e-0d4a-4a52-9a41-6a0d52a7c1f0",
      wms_session_status: "cancelled",
      wms_session_discarded: ["Gouda Cheese: 8"],
      wms_session_handed_over_from: "Anna",
      wms_session_handed_over_to: "Jan",
    };

    const changes = auditChanges(snapshot, "UPDATE", undefined, screenT);

    expect(changes.map((change) => [change.path, change.to])).toEqual([
      ["wms_session_status", "Anulowana"],
      ["wms_session_discarded", "Gouda Cheese: 8"],
      ["wms_session_handed_over_from", "Anna"],
      ["wms_session_handed_over_to", "Jan"],
    ]);
    expect(
      changes.map((change) =>
        auditFieldLabel(change.path, catalogueT(plCommon)),
      ),
    ).toEqual([
      "Status sesji",
      "Odrzucone skany",
      "Przekazana od",
      "Przekazana do",
    ]);
  });

  it("labels the journal keys in every supported language", () => {
    const keys = [
      "wms_session_id",
      "wms_session_status",
      "wms_session_discarded",
      "wms_session_handed_over_from",
      "wms_session_handed_over_to",
      "picked_together",
      "held_quantity",
      "discrepancy_code",
      "discrepancy_reason",
    ];

    for (const catalog of [enCommon, plCommon, deCommon, frCommon, esCommon]) {
      for (const key of keys) {
        expect(auditFieldLabel(key, catalogueT(catalog))).not.toBe(key);
      }
    }
  });

  it("keeps a session status nobody listed as it was written", () => {
    const changes = auditChanges(
      { wms_session_status: "parked" },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "wms_session_status", from: null, to: "parked" },
    ]);
  });
});

describe("auditChanges lowercase codes", () => {
  // `http_method: patch` is not a capitalised code, so the renderer reads the
  // catalogue under the field's own name, `http_method_patch`. A field with a
  // dictionary of its own (`usage`) keeps that dictionary.
  const catalogue = {
    common: {
      settings: {
        audit: {
          values: { http_method_patch: "Zmiana częściowa", internal: "NOPE" },
        },
      },
    },
  };
  const screenT = namespacedT(catalogue) as never;

  it("words a lowercase value through its field-scoped key", () => {
    const changes = auditChanges(
      { http_method: "patch" },
      "CREATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "http_method", from: null, to: "Zmiana częściowa" },
    ]);
  });

  it("words a usage through the locations dictionary, not the audit one", () => {
    const withUsage = namespacedT({
      ...catalogue,
      locations: { usage: { production: "Produkcja" } },
    }) as never;

    expect(
      auditChanges({ usage: "production" }, "CREATE", undefined, withUsage),
    ).toEqual([{ path: "usage", from: null, to: "Produkcja" }]);
  });

  it("does not read the bare lowercase value, which would reword free text", () => {
    const changes = auditChanges(
      { remark: "internal" },
      "CREATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([{ path: "remark", from: null, to: "internal" }]);
  });
});

describe("auditChanges", () => {
  it("names only the paths that moved inside a dictionary", () => {
    // The whole document is not printed on both sides of the arrow: a
    // product's nutrition data from a food database would appear twice, in one cell.
    const changes = auditChanges(
      {
        before: {
          meta_data: { nutrition: { fat: 1.8, carbs: 20 }, source: "off" },
        },
        after: {
          meta_data: { nutrition: { fat: 2.1, carbs: 20 }, source: "off" },
        },
      },
      "UPDATE",
    );

    expect(changes).toEqual([
      { path: "meta_data.nutrition.fat", from: "1.8", to: "2.1" },
    ]);
  });

  it("says nothing about a field that holds the same value on both sides", () => {
    const changes = auditChanges(
      {
        before: { name: "Canned peas", quantity: 1 },
        after: { name: "Canned peas", quantity: 3 },
      },
      "UPDATE",
    );

    expect(changes).toEqual([{ path: "quantity", from: "1", to: "3" }]);
  });

  it("notices a key that only one side has", () => {
    const changes = auditChanges(
      { before: {}, after: { group_label: "COLD" } },
      "UPDATE",
    );

    expect(changes).toEqual([{ path: "group_label", from: "—", to: "COLD" }]);
  });

  it("reads a CREATE as what the record came into the world with", () => {
    const changes = auditChanges(
      { name: "Rice", quantity: 2, description: "", price: 0 },
      "CREATE",
    );

    // The name is the Target column's job; empties and zeroes are not facts.
    expect(changes).toEqual([{ path: "quantity", from: null, to: "2" }]);
  });

  it("leaves out the routing word every created location carries", () => {
    // A location made by a person is always an internal place: the word
    // says nothing to the one who named the shelf.
    const changes = auditChanges(
      { name: "Shelf 3", parent_name: "Hall B", usage: "internal" },
      "CREATE",
    );

    expect(changes.map((change) => change.path)).toEqual(["parent_name"]);
  });

  it("reads a flat snapshot on UPDATE as the record of what happened", () => {
    // An UPDATE row with a flat snapshot printed "—" — the stock
    // take's close carried four counters and the cell showed nothing.
    const changes = auditChanges(
      {
        name: "QAF16 spis tolerancja 10",
        counted_items: 8,
        adjusted_items: 2,
        over_cap_accepted: 0,
        over_tolerance_accepted: 1,
      },
      "UPDATE",
    );

    expect(changes).toEqual([
      { path: "counted_items", from: null, to: "8" },
      { path: "adjusted_items", from: null, to: "2" },
      { path: "over_tolerance_accepted", from: null, to: "1" },
    ]);
  });

  it("reads a document confirmation's flat snapshot as a status change", () => {
    // The other measured shape: a document confirmed names its new status.
    const changes = auditChanges(
      {
        number: "INT/2026/002",
        new_status: "CONFIRMED",
        requires_approval: false,
        approval_workflow_configured: false,
      },
      "UPDATE",
    );

    // The number is what the Target column shows this row is about, so it is
    // not also a change line — the same rule a name has always followed.
    expect(changes).toEqual([
      { path: "new_status", from: null, to: "CONFIRMED" },
      { path: "requires_approval", from: null, to: "false" },
      {
        path: "approval_workflow_configured",
        from: null,
        to: "false",
      },
    ]);
  });

  it("reads a create's reference by the name the snapshot hung beside it", () => {
    // The journal writes `parent_name` next to `parent_id` at the moment of
    // the write. `Parent: 67d57628` is not an answer a reader can use.
    const changes = auditChanges(
      {
        name: "Probe Shelf",
        parent_id: "67d57628-1111-2222-3333-444455556666",
        parent_name: "Main Warehouse",
      },
      "CREATE",
    );

    // One line about the parent, named — not two, and not the uuid.
    expect(changes).toEqual([
      { path: "parent_id", from: null, to: "Main Warehouse" },
    ]);
  });

  it("names both sides of a move from the pair the snapshot carries", () => {
    const changes = auditChanges(
      {
        name: "QA Item",
        before: {
          parent_id: "67d57628-1111-2222-3333-444455556666",
          parent_name: "Old shelf",
        },
        after: {
          parent_id: "84f70f85-1111-2222-3333-444455556666",
          parent_name: "New shelf",
        },
      },
      "UPDATE",
    );

    expect(changes).toEqual([
      { path: "parent_id", from: "Old shelf", to: "New shelf" },
    ]);
  });

  it("still shortens an id the snapshot left unnamed", () => {
    const changes = auditChanges(
      {
        before: { location_id: "67d57628-1111-2222-3333-444455556666" },
        after: { location_id: "84f70f85-1111-2222-3333-444455556666" },
      },
      "UPDATE",
    );

    expect(changes).toEqual([
      { path: "location_id", from: "67d57628", to: "84f70f85" },
    ]);
  });

  it("reads a category in the word its code translates to", () => {
    // A seeded category carries its seed's English name and is *read* by its
    // code — the product screen says "Nabiał" where the record says "Dairy".
    // The journal writes both, so it can say the word the screen says.
    const labels: Record<string, string> = {
      "categories:codes.dairy": "Nabiał",
      "categories:codes.cheese": "Ser",
    };
    const translate = ((key: string, opts?: { defaultValue?: string }) =>
      labels[key] ?? opts?.defaultValue ?? key) as unknown as Parameters<
      typeof auditChanges
    >[3];

    const changes = auditChanges(
      {
        name: "Milk",
        before: {
          category_id: "67d57628-1111-2222-3333-444455556666",
          category_name: "Dairy",
          category_code: "dairy",
        },
        after: {
          category_id: "84f70f85-1111-2222-3333-444455556666",
          category_name: "Cheese",
          category_code: "cheese",
        },
      },
      "UPDATE",
      undefined,
      translate,
    );

    // One line, named — the code is how the name reads, not a change of its
    // own.
    expect(changes).toEqual([
      { path: "category_id", from: "Nabiał", to: "Ser" },
    ]);
  });

  it("keeps the name written down when no catalogue knows the code", () => {
    const translate = ((_key: string, opts?: { defaultValue?: string }) =>
      opts?.defaultValue ?? "") as unknown as Parameters<
      typeof auditChanges
    >[3];

    const changes = auditChanges(
      {
        name: "Milk",
        category_id: "67d57628-1111-2222-3333-444455556666",
        category_name: "Dairy",
        category_code: "a_code_no_language_has",
      },
      "CREATE",
      undefined,
      translate,
    );

    expect(changes).toEqual([{ path: "category_id", from: null, to: "Dairy" }]);
  });

  it("drops a line where nothing turned into nothing", () => {
    // The edit form posts its whole state, so an untouched description arrived
    // as "" beside a column holding NULL and the row read `Description: — →`
    // — a change of nothing into nothing, which on a location move was the
    // line that pushed the parent under "Show the whole change".
    const changes = auditChanges(
      {
        before: { description: null, parent_id: null, parent_name: null },
        after: { description: "", parent_id: null, parent_name: null },
      },
      "UPDATE",
    );

    expect(changes).toEqual([]);
  });

  it("reads a custom role taken away as the role it named, not a dash", () => {
    // A custom role is removed over the built-in path, so the level reads the
    // same on both sides and the reference is the only thing that moved. The
    // name beside the id is what makes the row say which role went away
    // instead of showing `—` in the Detail column.
    const changes = auditChanges(
      {
        name: "member@example.com",
        before: {
          role: "user",
          role_id: "67d57628-1111-2222-3333-444455556666",
          role_name: "Magazynier",
        },
        after: { role: "user" },
      },
      "UPDATE",
    );

    expect(changes).toEqual([{ path: "role_id", from: "Magazynier", to: "—" }]);
  });

  it("names the custom role a swap took away, with no level to carry it", () => {
    // The other direction: one custom role replaced by another. It arrives as
    // `role_id` alone, and the level reads the same on both sides — so unless
    // the role that went away is named here, the row says one role is held
    // and the other never was.
    const changes = auditChanges(
      {
        name: "member@example.com",
        before: {
          role: "user",
          role_id: "67d57628-1111-2222-3333-444455556666",
          role_name: "Magazynier",
        },
        after: {
          role: "user",
          role_id: "84f70f85-1111-2222-3333-444455556666",
        },
      },
      "UPDATE",
    );

    expect(changes).toEqual([
      { path: "role_id", from: "Magazynier", to: "84f70f85" },
    ]);
  });

  it("keeps the context beside a change, so it says which line moved", () => {
    // A recipe's ingredient line: "Qty per batch: 2 → 5" about a recipe with
    // nine ingredients is not an answer. The field naming the line is a fact,
    // not a difference, so it reads the way a create's fields do.
    const changes = auditChanges(
      {
        name: "Powidła śliwkowe",
        ingredient: "Śliwki węgierki",
        before: { qty_per_batch: 2 },
        after: { qty_per_batch: 5 },
      },
      "UPDATE",
    );

    expect(changes).toEqual([
      { path: "qty_per_batch", from: "2", to: "5" },
      { path: "ingredient", from: null, to: "Śliwki węgierki" },
    ]);
  });

  it("does not print a change dictionary as JSON", () => {
    // The maker's own `{changed: {field: {from, to}}}` shape is not printed as
    // `Changed: {"qty_per_batch":{"from":2,"to":5}}` in one cell, one
    // reader, no meaning. The shape is gone from the writer; this pins the
    // reading side against it coming back.
    const changes = auditChanges(
      {
        name: "Powidła śliwkowe",
        before: { uom: null },
        after: { uom: "kg" },
      },
      "UPDATE",
    );

    expect(changes).toEqual([{ path: "uom", from: "—", to: "kg" }]);
    expect(JSON.stringify(changes)).not.toContain('from\\":');
  });

  it("reads a nested setting written for the first time as its fields", () => {
    // A module's settings snapshot takes the schema default for a key the
    // record did not hold yet, and an object field has no default: the entry
    // arrived as `jina: null → {api_key}`. Walking only pairs where BOTH
    // sides are objects printed the whole value — `Jina: — →
    // {"api_key":"**********"}` — with the field name, the only part a reader
    // can act on, lost inside the JSON.
    const changes = auditChanges(
      {
        name: "recipes",
        before: { jina: null },
        after: { jina: { api_key: "**********" } },
      },
      "UPDATE",
    );

    expect(changes).toEqual([
      { path: "jina.api_key", from: "—", to: "**********" },
    ]);
  });

  it("reads a nested setting that was cleared as the fields that went", () => {
    const changes = auditChanges(
      {
        name: "recipes",
        before: { jina: { api_key: "**********" } },
        after: { jina: null },
      },
      "UPDATE",
    );

    expect(changes).toEqual([
      { path: "jina.api_key", from: "**********", to: "—" },
    ]);
  });

  it("names a record by its number when it has no name", () => {
    expect(snapshotIdentity({ number: "IN/2026/009" })).toBe("IN/2026/009");
  });

  it("prefers the name where a record carries both", () => {
    expect(snapshotIdentity({ name: "Milk", number: "X/1" })).toBe("Milk");
  });

  it("hands back nothing for a snapshot that names no record", () => {
    expect(snapshotIdentity({ quantity: 4 })).toBeNull();
    expect(snapshotIdentity({ name: "  " })).toBeNull();
    expect(snapshotIdentity(null)).toBeNull();
  });

  it("gives up on depth rather than following a document forever", () => {
    const deep = (leaf: unknown) => ({ a: { b: { c: { d: leaf } } } });
    const changes = auditChanges(
      { before: deep({ e: 1 }), after: deep({ e: 2 }) },
      "UPDATE",
    );

    expect(changes).toHaveLength(1);
    expect(changes[0].path).toBe("a.b.c.d");
  });

  it("skips the envelope's own before/after when they sit inside a field", () => {
    // A nested snapshot that wraps its own two sides — `meta: {before,
    // after, x}` — is not read as the record's fields, so the row never names
    // `Meta › before › …` in place of what moved. The names are the envelope's at every
    // depth, never a field of the record; `meta.x` is one, and it is the
    // same on both sides here, so the entry moved nothing.
    const changes = auditChanges(
      {
        before: { meta: { before: { a: 1 }, after: { b: 1 }, x: 1 } },
        after: { meta: { before: { a: 2 }, after: { b: 2 }, x: 1 } },
      },
      "UPDATE",
    );

    expect(changes).toEqual([]);
  });
});

describe("the changed-fields list on a journal line", () => {
  it("does not list the storage block beside the lines from inside it", () => {
    const changes = auditChanges(
      {
        before: { meta_data: { equipment: { warranty_until: null } } },
        after: { meta_data: { equipment: { warranty_until: "2025-01-05" } } },
        fields: ["meta_data"],
      },
      "UPDATE",
      undefined,
      t,
    );

    expect(changes.map((change) => change.path)).toEqual([
      "meta_data.equipment.warranty_until",
    ]);
  });

  it("reads the fields list through the field catalogue", () => {
    // The item update writes which fields moved beside the two sides, and
    // the line printed the names raw — "Pola: brand" — while the very
    // same names, met as change lines, read in the reader's language. The
    // elements are field names, so they go through the same catalogue; a
    // field no catalogue names stays raw, visible, not blanked out.
    const changes = auditChanges(
      {
        name: "Canned peas",
        before: { quantity: 2, brand: "Heinz" },
        after: { quantity: 5, brand: "Bonduelle" },
        fields: ["quantity", "brand"],
      },
      "UPDATE",
      undefined,
      t,
    );

    expect(changes).toContainEqual({
      path: "fields",
      from: null,
      to: "Quantity, brand",
    });
  });

  it("does not repeat a field the diff already speaks as flat context", () => {
    // Moving a webhook's address: the snapshot carries the url flat beside
    // the two sides, and the line appears once under its key.
    const changes = auditChanges(
      {
        name: "Orders hook",
        url: "https://example.com/hook-moved",
        before: { url: "https://example.com/hook" },
        after: { url: "https://example.com/hook-moved" },
      },
      "UPDATE",
    );

    expect(changes).toEqual([
      {
        path: "url",
        from: "https://example.com/hook",
        to: "https://example.com/hook-moved",
      },
    ]);
  });

  it("keeps a flat field the diff does not speak as context", () => {
    const changes = auditChanges(
      {
        name: "Orders hook",
        url: "https://example.com/hook",
        before: { is_active: true },
        after: { is_active: false },
      },
      "UPDATE",
    );

    expect(changes.map((change) => change.path)).toEqual(["is_active", "url"]);
  });

  it("leaves out, for a phone, the names another line gives both sides of", () => {
    const said = (snapshot: Record<string, unknown>) =>
      withoutRepeatedFields(
        auditChanges(snapshot, "UPDATE", undefined, t),
        snapshot,
        t,
      ).map(({ path, to }) => [path, to]);
    const sides = { before: { quantity: 2 }, after: { quantity: 5 } };

    expect(said({ ...sides, fields: ["quantity"] })).toEqual([
      ["quantity", "5"],
    ]);
    // A field that is only named keeps its name.
    expect(said({ ...sides, fields: "quantity,brand" })).toEqual([
      ["quantity", "5"],
      ["fields", "brand"],
    ]);
    // A value with no "from" says nothing of what it was.
    expect(said({ brand: "Heinz", fields: ["brand"] })).toEqual([
      ["brand", "Heinz"],
      ["fields", "brand"],
    ]);
  });

  it("reads the list the same way when the entry is all context", () => {
    // The template bind writes the list without the two sides — a flat
    // snapshot — and flatFields reads both shapes, so the flat one gets
    // the catalogue too.
    const changes = auditChanges(
      { fields: ["quantity"] },
      "UPDATE",
      undefined,
      t,
    );

    expect(changes).toEqual([{ path: "fields", from: null, to: "Quantity" }]);
  });

  it("keeps the raw list when no translator is given", () => {
    // Without a reader there is no catalogue to consult; the value reads
    // as it always did. Green both ways — it pins the no-t shape.
    const changes = auditChanges({ fields: ["quantity"] }, "UPDATE");

    expect(changes).toEqual([{ path: "fields", from: null, to: "quantity" }]);
  });
});

describe("formatAuditValue", () => {
  it("rounds a float back to the number somebody meant", () => {
    // A nutrition figure stored as a 32-bit float reads back with eighteen
    // digits of rounding artefact.
    expect(formatAuditValue(1.7999999523162842)).toBe("1.8");
  });

  it("keeps a small value that rounding to a few places would flatten", () => {
    expect(formatAuditValue(0.0001234)).toBe("0.0001234");
  });

  it("leaves whole numbers alone", () => {
    expect(formatAuditValue(20)).toBe("20");
  });

  it("prints the store's decimal string as the number it stands for", () => {
    // One journal row read "Quantity: 0 → 2.000": the number typed beside
    // the database's own scale. Both sides are now the reader's number —
    // no trailing zeros the store kept, no separator the store used.
    expect(formatAuditValue("2.000")).toBe("2");
    expect(formatAuditValue("0.500")).toBe("0.5");
  });

  it("shortens an id it cannot name", () => {
    expect(formatAuditValue("1245b1db-1111-2222-3333-444455556666")).toBe(
      "1245b1db",
    );
  });

  it("names an id when the page knows one", () => {
    expect(
      formatAuditValue("1245b1db-1111-2222-3333-444455556666", (uuid) =>
        uuid.startsWith("1245") ? "Kilograms" : null,
      ),
    ).toBe("Kilograms");
  });

  it("prints a timestamp the way the column beside it does", () => {
    // `deadline: 2026-09-25T23:59:59.999999+00:00` is shown the way the other
    // rows of its column are, not as written — microseconds, offset and all:
    // those rows say "18.09.2026, 14:41". The exact rendering is the
    // formatter's business; what this pins is that the value is not ISO.
    const printed = formatAuditValue("2026-09-25T23:59:59.999999+00:00");

    expect(printed).not.toContain("T23:59:59");
    expect(printed).not.toContain("+00:00");
    expect(printed).toContain("2026");
  });

  it("leaves a date it cannot parse alone rather than losing it", () => {
    expect(formatAuditValue("2026-09")).toBe("2026-09");
    expect(formatAuditValue("not-a-date")).toBe("not-a-date");
  });

  it("keeps a day a day — no midnight invented for it", () => {
    // `expiry_date` carries `2026-01-01` and nothing else. Read as a
    // timestamp it printed "01/01/2026, 12:00 AM", a moment nobody
    // recorded, on a field the journal shows for a date somebody picked.
    expect(formatAuditValue("2026-01-01")).not.toContain(":");
    expect(formatAuditValue("2026-01-01")).toContain("2026");
  });

  it("reads a code the catalogue knows as the word it stands for", () => {
    const translate = ((key: string, opts?: { defaultValue?: string }) =>
      key === "common:settings.audit.values.ALL"
        ? "Wszystkie"
        : (opts?.defaultValue ?? key)) as unknown as Parameters<
      typeof formatAuditValue
    >[2];

    expect(formatAuditValue("ALL", undefined, translate)).toBe("Wszystkie");
  });

  it("leaves a code the catalogue does not know as it arrived", () => {
    expect(formatAuditValue("PENDING_RETRY", undefined, t)).toBe(
      "PENDING_RETRY",
    );
  });
});

describe("auditFieldLabel", () => {
  it("uses the translation when the catalog has one", () => {
    expect(auditFieldLabel("uom_id", t)).toBe("Unit");
  });

  it("prints an unnamed field as the record wrote it", () => {
    // The fallback leaves `storage_location_id` as written, not tidied into
    // "Storage location" — a shape no reader can tell from a translated label, which
    // is how forty fields went out in English in a Polish journal.
    expect(auditFieldLabel("min_quantity", t)).toBe("min_quantity");
    expect(auditFieldLabel("storage_location_id", t)).toBe(
      "storage_location_id",
    );
  });

  it("keeps a nested path's parents so the value has an origin", () => {
    expect(auditFieldLabel("meta_data.nutrition.fat", t)).toBe(
      "nutrition › fat",
    );
  });

  it("names the block itself when nothing inside it is told apart", () => {
    expect(auditFieldLabel("meta_data", t)).toBe("Additional data");
  });

  it("names a module's setting the way its own settings screen names it", () => {
    // The row for a module's settings change tidied the stored key into
    // "Allow admin self approve" — words the reader could not find on any
    // screen, in a language the interface never showed. The module's schema
    // carries the key its own settings screen renders.
    const titles = {
      allow_admin_self_approve: "approvals:settings.allowAdminSelfApprove",
      "ai.purposeLabel": "recipes:ai.purposeLabel",
    };
    const moduleT = namespacedT({ approvals: plApprovals, recipes: plRecipes });

    expect(auditFieldLabel("allow_admin_self_approve", moduleT, titles)).toBe(
      "Administrator może zatwierdzać własne wnioski",
    );
    // A nested path — `AI › Purpose label` — is a title of its own, not
    // the parent's, so the leaf is what the schema is asked about.
    expect(auditFieldLabel("ai.purposeLabel", moduleT, titles)).toBe(
      plRecipes.ai.purposeLabel,
    );
  });

  it("prints the key itself when the module names that field nothing", () => {
    // The schema map is asked first, but an entry it does not name is not
    // tidied into "Threshold days": the reader gets the word the record
    // wrote, which is also what they get with no map at all.
    expect(auditFieldLabel("threshold_days", t, {})).toBe("threshold_days");
    expect(auditFieldLabel("threshold_days", t)).toBe("threshold_days");
  });
});

/** The page's translator over a real catalogue: the words a reader gets. */
function catalogueT(catalog: unknown): Parameters<typeof auditFieldLabel>[1] {
  const lookup = (key: string, opts?: { defaultValue?: string }): string => {
    const leaf = key
      .split(".")
      .reduce<unknown>(
        (node, segment) =>
          typeof node === "object" && node !== null
            ? (node as Record<string, unknown>)[segment]
            : undefined,
        catalog,
      );
    return typeof leaf === "string" ? leaf : (opts?.defaultValue ?? key);
  };
  return lookup as unknown as Parameters<typeof auditFieldLabel>[1];
}

/**
 * The same translator, for the keys a module writes: `approvals:settings.x`.
 *
 * A module's title key is namespace-prefixed, exactly as the settings screen
 * hands it to `t`, so a catalogue keyed by module is what has to answer it.
 */
function namespacedT(
  catalogues: Record<string, unknown>,
): Parameters<typeof auditFieldLabel>[1] {
  const lookups: Record<string, Parameters<typeof auditFieldLabel>[1]> = {};
  for (const [namespace, catalog] of Object.entries(catalogues)) {
    lookups[namespace] = catalogueT(catalog);
  }
  const lookup = (key: string, opts?: { defaultValue?: string }): string => {
    const [namespace, path] = key.split(":");
    const scoped = path === undefined ? undefined : lookups[namespace];
    return scoped ? scoped(path, opts) : (opts?.defaultValue ?? key);
  };
  return lookup as unknown as Parameters<typeof auditFieldLabel>[1];
}

describe("auditChanges order link events", () => {
  const orderLinkFields = [
    "lead_days",
    "cutoff_hour",
    "delivery_days",
    "availability",
    "seller_email",
    "seller_email_language",
    "contact_phone",
    "contact_email",
  ];

  it.each([
    ["en", enCommon],
    ["pl", plCommon],
    ["de", deCommon],
    ["fr", frCommon],
    ["es", esCommon],
    ["pt", ptCommon],
  ])("names the order link settings in %s", (language, catalog) => {
    for (const key of orderLinkFields) {
      expect(
        auditFieldLabel(key, catalogueT(catalog)),
        `${language}: ${key}`,
      ).not.toBe(key);
    }
    const values = (
      catalog as {
        settings: { audit: { values: Record<string, string> } };
      }
    ).settings.audit.values;
    expect(
      values.availability_words,
      `${language}: availability_words`,
    ).toBeTruthy();
    expect(
      values.availability_exact,
      `${language}: availability_exact`,
    ).toBeTruthy();
    const audit = (
      catalog as {
        settings: {
          audit: {
            actor: Record<string, string>;
            orderLinkActions: Record<string, string>;
          };
        };
      }
    ).settings.audit;
    for (const act of [
      "issued",
      "replaced",
      "switched_off",
      "sent",
      "order_received",
      "order_withdrawn",
    ]) {
      expect(
        audit.orderLinkActions[act],
        `${language}: orderLinkActions.${act}`,
      ).toBeTruthy();
    }
    expect(
      audit.actor.customerLink,
      `${language}: actor.customerLink`,
    ).toBeTruthy();
  });

  it("words the availability the customer sees", () => {
    const changes = auditChanges(
      { before: { availability: "words" }, after: { availability: "exact" } },
      "UPDATE",
      undefined,
      namespacedT({ common: plCommon }),
    );

    expect(changes).toEqual([
      { path: "availability", from: "Słownie", to: "Dokładne ilości" },
    ]);
  });

  it.each([
    "issued",
    "replaced",
    "switched_off",
    "sent",
    "order_received",
    "order_withdrawn",
  ])("hides the act the Action column words: %s", (act) => {
    const changes = auditChanges(
      { name: "Café Aroma", act, email: "cafe@example.com" },
      "UPDATE",
      undefined,
      namespacedT({ common: plCommon }),
    );

    expect(changes.map((change) => change.path)).toEqual(["email"]);
    expect(JSON.stringify(changes)).not.toContain(act);
  });

  it("keeps the order number in the details when the customer names the row", () => {
    const changes = auditChanges(
      {
        name: "Café Aroma",
        act: "order_received",
        number: "ZK/2026/001",
      },
      "UPDATE",
      undefined,
      namespacedT({ common: plCommon }),
    );

    expect(changes).toEqual([
      { path: "number", from: null, to: "ZK/2026/001" },
    ]);
  });

  it("keeps the order number as the identity when the entry carries no name", () => {
    const changes = auditChanges(
      { act: "order_received", number: "ZK/2026/001" },
      "UPDATE",
      undefined,
      namespacedT({ common: plCommon }),
    );

    expect(changes).toEqual([]);
  });
});

describe("a status an entry writes as its old and new value", () => {
  const screenT = namespacedT({
    common: plCommon,
    stock_takes: plStockTakes,
  });

  it("reads as one move, so a row says what the record became", () => {
    const changes = auditChanges(
      {
        number: "IN/2026/004",
        old_status: "CONFIRMED",
        new_status: "CANCELLED",
      },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "status", from: "Potwierdzone", to: "Anulowane" },
    ]);
  });

  it("names what did not arrive when a purchase order closed short", () => {
    const changes = auditChanges(
      {
        number: "PO/2026/007",
        not_delivered: [{ name: "Mąka", quantity: "10", unit: "pcs" }],
        before: { status: "CONFIRMED" },
        after: { status: "CLOSED" },
      },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "status", from: "Potwierdzone", to: "Zamknięte" },
      { path: "not_delivered", from: null, to: "Mąka × 10 szt." },
    ]);
    expect(auditFieldLabel("not_delivered", catalogueT(plCommon))).toBe(
      "Niedostarczono",
    );
  });

  it("names a stock take's statuses as its own screen does", () => {
    const changes = auditChanges(
      { old_status: "in_progress", new_status: "cancelled" },
      "UPDATE",
      undefined,
      screenT,
    );

    const { in_progress, cancelled } = plStockTakes.statuses;
    expect(changes).toEqual([
      { path: "status", from: in_progress, to: cancelled },
    ]);
  });
});

describe("a value the history says in the words of its screen", () => {
  const languages: Array<
    [
      string,
      unknown,
      { statuses: Record<string, string> },
      { removalStrategy: { fifoValue: string; fefoValue: string } },
    ]
  > = [
    ["en", enCommon, enStockTakes, enItems],
    ["pl", plCommon, plStockTakes, plItems],
    ["de", deCommon, deStockTakes, deItems],
    ["fr", frCommon, frStockTakes, frItems],
    ["es", esCommon, esStockTakes, esItems],
    ["pt", ptCommon, ptStockTakes, ptItems],
  ];

  // The catalogue alone, so the words are its own and not the stock take's.
  it.each(languages)("names every status move in %s", (_, common, takes) => {
    const t = namespacedT({ common });
    for (const status of ["draft", "in_progress", "completed", "cancelled"]) {
      const word = takes.statuses[status];
      expect(
        auditChanges(
          { old_status: status, new_status: status },
          "UPDATE",
          undefined,
          t,
        ),
      ).toEqual([{ path: "status", from: word, to: word }]);
    }
  });

  it.each(languages)(
    "names the order of issue in %s",
    (_, common, __, items) => {
      expect(
        auditChanges(
          {
            before: { default_removal_strategy: "FIFO" },
            after: { default_removal_strategy: "FEFO" },
          },
          "UPDATE",
          undefined,
          namespacedT({ common }),
        ),
      ).toEqual([
        {
          path: "default_removal_strategy",
          from: items.removalStrategy.fifoValue,
          to: items.removalStrategy.fefoValue,
        },
      ]);
    },
  );
});

describe("the labels a role change prints", () => {
  it("gives the custom role its own line in every supported language", () => {
    // A custom → built-in swap printed "Role" on both lines: the removed
    // role's line had no catalogue entry and fell back to its tidied
    // identifier, which is English in every language. The label that names
    // the custom role is its own key now, and it is not the level's.
    const expected: Array<[unknown, string]> = [
      [enCommon, "Custom role"],
      [plCommon, "Rola własna"],
      [deCommon, "Eigene Rolle"],
      [frCommon, "Rôle personnalisé"],
      [esCommon, "Rol personalizado"],
    ];

    for (const [catalog, label] of expected) {
      expect(auditFieldLabel("role_id", catalogueT(catalog))).toBe(label);
      expect(auditFieldLabel("role", catalogueT(catalog))).not.toBe(label);
    }
  });

  it("keeps the two lines of a custom → built-in swap apart", () => {
    const changes = auditChanges(
      {
        name: "member@example.com",
        before: {
          role: "user",
          role_id: "67d57628-1111-2222-3333-444455556666",
          role_name: "Magazynier",
        },
        after: { role: "manager" },
      },
      "UPDATE",
    );
    const labels = changes.map((change) =>
      auditFieldLabel(change.path, catalogueT(plCommon)),
    );

    // `role` now has an entry of its own ("Rola"); before that it fell
    // through to the tidied identifier and read "Role" in Polish too.
    expect(labels).toEqual(["Rola", "Rola własna"]);
  });
});

describe("the labels the recipe journal prints", () => {
  // The keys the maker recipe journal writes into its snapshots (see
  // recipe_service's log_recipe_change calls). A key the catalogue does not
  // name is now printed as the record wrote it — `ingredient_added` — which
  // is the same word in every language, so the guard stands: the journal
  // has to name these itself.
  const recipeJournalKeys = [
    "ingredient_added",
    "ingredient_removed",
    "output",
    "copied_from_culinary_recipe",
    "lines",
    "lines_removed",
    "cost_line_added",
    "cost_line_removed",
  ];

  const catalogues: Array<[string, unknown]> = [
    ["en", enCommon],
    ["pl", plCommon],
    ["de", deCommon],
    ["fr", frCommon],
    ["es", esCommon],
  ];

  it.each(catalogues)("names every journal key in %s", (_language, catalog) => {
    const translator = catalogueT(catalog);
    for (const key of recipeJournalKeys) {
      expect(
        translator(`settings.audit.fields.${key}`, { defaultValue: "" }),
      ).not.toBe("");
    }
  });

  it("does not read the tidied identifier on a Polish screen", () => {
    const translator = catalogueT(plCommon);
    expect(auditFieldLabel("ingredient_added", translator)).not.toBe(
      "Ingredient added",
    );
    expect(auditFieldLabel("output", translator)).not.toBe("Output");
  });
});

describe("a receipt's cost variance on the journal", () => {
  const snapshot = {
    number: "PZ/2026/0001",
    cost_added: "35.00",
    occurred_on: "2026-11-10",
    cost_kind: "freight",
    amount: "35.00",
    currency: "USD",
    reason: "Late freight invoice",
  };

  it("leads with the cost change and the day it belongs to", () => {
    const changes = auditChanges(
      snapshot,
      "UPDATE",
      undefined,
      catalogueT(plCommon),
      "document",
    );

    expect(changes.slice(0, 2).map((change) => change.path)).toEqual([
      "cost_added",
      "occurred_on",
    ]);
    expect(auditFieldLabel(changes[0].path, catalogueT(plCommon))).toBe(
      "Dodany koszt",
    );
    expect(changes[1].to).toBe("Nov 10, 2026");
  });

  it.each([
    ["en", enCommon],
    ["pl", plCommon],
    ["de", deCommon],
    ["fr", frCommon],
    ["es", esCommon],
    ["pt", ptCommon],
  ])("names a removed cost in %s", (_language, catalog) => {
    const translator = catalogueT(catalog);
    expect(
      translator("settings.audit.fields.cost_removed", { defaultValue: "" }),
    ).not.toBe("");
  });
});

describe("a rotated secret on a journal line", () => {
  const rotation = {
    before: { jina: { api_key: "**********" } },
    after: { jina: { api_key: "ROTATED_VALUE" } },
  };

  it("reads as a change, not as a dash", () => {
    // Both sides masked to the same ten asterisks, and the line was
    // dropped as `X → X`: a key that had just been replaced left the
    // Details column showing "—". The value is still not printed.
    const changes = auditChanges(
      rotation,
      "UPDATE",
      undefined,
      namespacedT({ common: plCommon }) as never,
    );

    expect(changes).toHaveLength(1);
    expect(changes[0].path).toBe("jina.api_key");
    expect(changes[0].from).toBe("**********");
    expect(changes[0].to).not.toBe(changes[0].from);
  });

  it("says it in the reader's language, never the sentinel", () => {
    for (const [language, catalog] of [
      ["pl", plCommon],
      ["en", enCommon],
      ["de", deCommon],
      ["fr", frCommon],
      ["es", esCommon],
    ] as const) {
      const changes = auditChanges(
        rotation,
        "UPDATE",
        undefined,
        namespacedT({ common: catalog }) as never,
      );
      // The catalogue's own sentence, not the key and not the sentinel:
      // a translator that silently answers with the key it was handed
      // would satisfy "not the sentinel" and still print gibberish.
      expect(changes[0].to, language).toBe(
        catalog.settings.audit.secretChanged,
      );
      expect(changes[0].to, language).not.toContain("ROTATED_VALUE");
      expect(changes[0].to, language).not.toContain(":");
    }
  });

  it("still shows nothing where the secret did not move", () => {
    const changes = auditChanges(
      {
        before: { jina: { api_key: "**********" }, threshold: 1 },
        after: { jina: { api_key: "**********" }, threshold: 2 },
      },
      "UPDATE",
      undefined,
      namespacedT({ common: plCommon }) as never,
    );

    expect(changes.map((change) => change.path)).toEqual(["threshold"]);
  });
});

describe("formatAuditValue booleans", () => {
  // "Analytics enabled: true → false" is English grammar wearing a Polish
  // label: a boolean is an answer, and the journal reads answers in the
  // interface's language like every other value it prints. The key carries
  // its `common:` namespace: the reader is reached from screens whose
  // translator is bound elsewhere — the item card reads with `items`.
  const catalogueT = namespacedT({
    common: plCommon,
  }) as unknown as Parameters<typeof formatAuditValue>[2];

  it("reads a boolean through the catalogue", () => {
    expect(formatAuditValue(true, undefined, catalogueT)).toBe("Tak");
    expect(formatAuditValue(false, undefined, catalogueT)).toBe("Nie");
  });

  it("reads both sides of a toggled setting in the interface's language", () => {
    const changes = auditChanges(
      {
        before: { enable_analytics: true },
        after: { enable_analytics: false },
      },
      "UPDATE",
      undefined,
      catalogueT as never,
    );

    expect(changes[0]).toEqual({
      path: "enable_analytics",
      from: "Tak",
      to: "Nie",
    });
    expect(JSON.stringify(changes)).not.toContain(": true");
  });

  it("keeps the raw literal when no catalogue is loaded yet", () => {
    // Boot order: the spinner can show before translations arrive, and the
    // journal row cannot do better than the literal it was handed.
    expect(formatAuditValue(true)).toBe("true");
  });

  it("every catalogue carries the pair in every language", () => {
    for (const [language, common] of Object.entries({
      en: enCommon,
      pl: plCommon,
      de: deCommon,
      es: esCommon,
      fr: frCommon,
      pt: ptCommon,
    })) {
      const values = (
        common as { settings: { audit: { values: Record<string, string> } } }
      ).settings.audit.values;
      expect(values.YES, language).toBeTruthy();
      expect(values.NO, language).toBeTruthy();
    }
  });
});

/**
 * The module catalogues, keyed `<module>/<language>`, so a test can ask a
 * list what it calls a code without twenty static imports.
 */
const moduleBundles = import.meta.glob<{ default: Record<string, unknown> }>(
  "../../*/i18n/*.json",
  { eager: true },
);

function moduleBundle(
  module: string,
  language: string,
): Record<string, unknown> {
  const path = `../../${module}/i18n/${language}.json`;
  const found = moduleBundles[path];
  if (!found) throw new Error(`missing module catalogue ${path}`);
  return found.default;
}

/** A dictionary as string→string, for the maps the lists read. */
function wordMap(value: unknown): Record<string, string> {
  return value as Record<string, string>;
}

describe("formatAuditValue statuses", () => {
  // The journal printed the code the backend stores — "Nowy status:
  // CONFIRMED" beside "Poprzedni status: …", in a column that spells every
  // other value the way the reader's interface does. A status is not a
  // code to the reader: the list that owns the record shows a word, and
  // the journal reads the dictionary that list reads.
  const CATALOGUES = {
    en: enCommon,
    pl: plCommon,
    de: deCommon,
    fr: frCommon,
    es: esCommon,
  } as const;

  /** The five codes a document, an order and a production run move through. */
  const ORDER_STATUSES = [
    "DRAFT",
    "PENDING_APPROVAL",
    "CONFIRMED",
    "COMPLETED",
    "CANCELLED",
  ] as const;

  /** The codes an approval request moves through, and its keys in the list. */
  const APPROVAL_STATUSES: Array<[string, string]> = [
    ["PENDING", "pending"],
    ["IN_PROGRESS", "inProgress"],
    ["APPROVED", "approved"],
    ["REJECTED", "rejected"],
  ];

  /** The codes an asset's status machine moves through. */
  const ASSET_STATUSES = [
    "AVAILABLE",
    "DEPLOYED",
    "MAINTENANCE",
    "RETIRED",
  ] as const;

  it("reads a confirmed order as the word its own list shows", () => {
    // The measured defect: a confirmed purchase order read
    // "Nowy status: CONFIRMED" while the order list beside it said
    // "Potwierdzone". The journal had no word for the code at all.
    expect(
      formatAuditValue(
        "CONFIRMED",
        undefined,
        namespacedT({ common: plCommon }) as never,
      ),
    ).toBe("Potwierdzone");
  });

  it("says the change, not the code, on a confirmed order's line", () => {
    const changes = auditChanges(
      { number: "PO/2026/001", new_status: "CONFIRMED" },
      "UPDATE",
      undefined,
      namespacedT({ common: plCommon }) as never,
    );

    expect(changes).toContainEqual({
      path: "new_status",
      from: null,
      to: "Potwierdzone",
    });
    expect(JSON.stringify(changes)).not.toContain("CONFIRMED");
  });

  it.each(Object.entries(CATALOGUES))(
    "%s reads each status through the dictionary its list reads",
    (language, common) => {
      const values = wordMap(
        (common as { settings: { audit: { values: unknown } } }).settings.audit
          .values,
      );
      const documents = wordMap(moduleBundle("warehouse", language).status);
      const orders = wordMap(moduleBundle("purchase_orders", language).status);
      const approvals = wordMap(moduleBundle("approvals", language).request);
      const equipment = moduleBundle("equipment", language);
      const campaign = wordMap(
        (equipment.attestation as Record<string, unknown>).status,
      );
      const assets = wordMap(equipment.status);

      for (const code of ORDER_STATUSES) {
        expect(values[code], `${language} ${code}`).toBe(documents[code]);
        // One code, one word: the order list and the document list were
        // written apart and agree on every one of the five.
        expect(values[code], `${language} ${code}`).toBe(orders[code]);
      }
      // A closed-short order is the purchase orders' own ending, read in
      // the word its list shows.
      expect(values.CLOSED, `${language} CLOSED`).toBe(orders.CLOSED);
      for (const [code, key] of APPROVAL_STATUSES) {
        expect(values[code], `${language} ${code}`).toBe(approvals[key]);
      }
      // An attestation is the one record whose "closed" is not the
      // order's "completed" (Zamknięta against Zakończone): one code
      // cannot carry two words, and the row names the record it is about.
      expect(values.ACTIVE, `${language} ACTIVE`).toBe(campaign.ACTIVE);
      for (const code of ASSET_STATUSES) {
        expect(values[code], `${language} ${code}`).toBe(
          assets[code.toLowerCase()],
        );
      }
    },
  );

  it.each(Object.entries(CATALOGUES))(
    "%s names an undone production run as its own screen does",
    (language, common) => {
      const values = wordMap(
        (common as { settings: { audit: { values: unknown } } }).settings.audit
          .values,
      );
      const runs = wordMap(
        (
          moduleBundle("maker", language).productionList as Record<
            string,
            unknown
          >
        ).status,
      );
      // The run keeps its row and is marked REVERSED; the journal printed
      // the code because the catalogue had no word for it.
      expect(runs.reversed, `${language} maker`).toBeTruthy();
      expect(values.REVERSED, `${language} REVERSED`).toBe(runs.reversed);
    },
  );

  it.each([...Object.entries(CATALOGUES), ["pt", ptCommon] as const])(
    "%s names how a recipe estimates its output as the run form does",
    (language, common) => {
      const { fields, values } = (
        common as {
          settings: { audit: { fields: unknown; values: unknown } };
        }
      ).settings.audit;
      const form = (
        moduleBundle("maker", language).fromIngredients as Record<
          string,
          unknown
        >
      ).method;
      const method = wordMap(form);
      expect(wordMap(fields).estimate_method, language).toBe(method.label);
      expect(wordMap(values).estimate_method_WEIGHT, language).toBe(
        method.weight,
      );
      expect(wordMap(values).estimate_method_LIMITING, language).toBe(
        method.limiting,
      );
    },
  );

  it.each([...Object.entries(CATALOGUES), ["pt", ptCommon] as const])(
    "%s names a recipe's rule for different quantities as its BOM card does",
    (language, common) => {
      const { fields, values } = (
        common as {
          settings: { audit: { fields: unknown; values: unknown } };
        }
      ).settings.audit;
      const card = wordMap(
        moduleBundle("maker", language).consumptionRule as Record<
          string,
          unknown
        >,
      );
      expect(wordMap(fields).consumption_rule, language).toBe(card.label);
      expect(wordMap(values).consumption_rule_ALLOW, language).toBe(card.allow);
      expect(wordMap(values).consumption_rule_WARN, language).toBe(card.warn);
      expect(wordMap(values).consumption_rule_BLOCK, language).toBe(card.block);
    },
  );
});

describe("auditChanges category field definitions", () => {
  const words: Record<string, string> = {
    "modules:fieldBuilder.types.select": "Dropdown",
    "modules:fieldBuilder.types.text": "Text",
    "common:settings.audit.fieldDefinitions.required": "required",
    "common:settings.audit.fieldDefinitions.added": "Added field {{field}}",
    "common:settings.audit.fieldDefinitions.removed": "Removed field {{field}}",
    "common:settings.audit.fieldDefinitions.changed": "Changed field {{field}}",
  };
  const say = ((key: string, opts?: Record<string, unknown>) =>
    (words[key] ?? String(opts?.defaultValue ?? key)).replace(
      "{{field}}",
      String(opts?.field),
    )) as unknown as Parameters<typeof auditFieldLabel>[1];
  const threadSize = {
    key: "thread_size",
    type: "select",
    label: "Thread size",
    options: ["M4", "M6"],
    required: true,
  };
  const colour = { key: "colour", type: "text", label: "Colour" };

  it("names an added field by label and type, not as JSON", () => {
    const [change] = auditChanges(
      {
        before: { field_definitions: [colour] },
        after: { field_definitions: [colour, threadSize] },
      },
      "UPDATE",
      undefined,
      say,
    );

    expect(change.path).toBe("field_definitions");
    expect(change.to).toBe("Added field Thread size (Dropdown, required)");
    expect(change.to).not.toContain("{");
  });

  it("names removed and changed fields as well", () => {
    const [change] = auditChanges(
      {
        before: { field_definitions: [colour, threadSize] },
        after: {
          field_definitions: [{ ...threadSize, required: false }],
        },
      },
      "UPDATE",
      undefined,
      say,
    );

    expect(change.to).toBe(
      "Changed field Thread size (Dropdown); Removed field Colour (Text)",
    );
  });

  it("names the fields a deleted category carried, without a verb", () => {
    // HARD_DELETE keeps the definitions flat, as they stood: nothing was added.
    const [change] = auditChanges(
      { name: "Fasteners", field_definitions: [threadSize, colour] },
      "HARD_DELETE",
      undefined,
      say,
    );

    expect(change.from).toBeNull();
    expect(change.to).toBe("Thread size (Dropdown, required), Colour (Text)");
  });

  it("leaves an update's change without a left side to draw an arrow from", () => {
    const [change] = auditChanges(
      {
        before: { field_definitions: null },
        after: { field_definitions: [colour] },
      },
      "UPDATE",
      undefined,
      say,
    );

    expect(change.from).toBeNull();
    expect(change.to).toBe("Added field Colour (Text)");
  });
});

describe("auditChanges on a creation that names its owning module", () => {
  it("keeps the module out of the change lines: it says what kind of record the row is", () => {
    const changes = auditChanges(
      { name: "Laptop", quantity: 1, module_name: "equipment" },
      "CREATE",
    );

    expect(changes.map((change) => change.path)).toEqual(["quantity"]);
  });
});

describe("auditChanges on a purchase order", () => {
  // The catalogue helper does not interpolate; the real translator does.
  const lookup = namespacedT({ common: plCommon }) as unknown as (
    key: string,
    opts?: Record<string, unknown>,
  ) => string;
  const say = ((key: string, opts: Record<string, unknown> = {}) =>
    lookup(key, opts).replace(/{{(\w+)}}/g, (_, name: string) =>
      String(opts[name] ?? ""),
    )) as never;

  it("reads the decision on an order in the reader's word", () => {
    const changes = auditChanges(
      { number: "PO-1", approval: "rejected", notes: "too dear" },
      "UPDATE",
      undefined,
      say,
    );

    expect(changes).toContainEqual({
      path: "approval",
      from: null,
      to: plCommon.settings.audit.values.approval_rejected,
    });
    expect(JSON.stringify(changes)).not.toContain("rejected");
  });

  it("words an order line from its parts, with no id and no English", () => {
    const [change] = auditChanges(
      {
        before: { lines: [{ name: "Śruba", quantity: "2" }] },
        after: {
          lines: [
            {
              name: "Śruba",
              quantity: "2.000",
              unit: "szt.",
              unit_price: "3.50",
              tax_rate: "23",
              product: "Śruba M6",
              reorder_rule: "Regał A",
              notes: "pilne",
            },
          ],
        },
      },
      "UPDATE",
      undefined,
      say,
    );

    expect(change.path).toBe("lines");
    expect(change.to).toBe(
      "Śruba × 2 szt. @ 3.5 · VAT 23% · produkt: Śruba M6 · reguła uzupełnień: Regał A · notatka: pilne",
    );
  });

  it("names the new snapshot keys in every language the journal ships", () => {
    for (const catalog of [enCommon, plCommon, deCommon, frCommon, esCommon]) {
      for (const key of [
        "emailed_to",
        "imported_from",
        "skipped",
        "approval",
      ] as const) {
        expect(catalog.settings.audit.fields[key]).toBeTruthy();
      }
    }
  });
});

describe("the journal reads coded values in words", () => {
  const screenT = namespacedT({
    common: plCommon,
    equipment: plEquipment,
    approvals: plApprovals,
    items: plItems,
  });

  it("names a maintenance type and an attestation answer as their screens do", () => {
    const [maintenance] = auditChanges(
      { maintenance_type: "REPAIR" },
      "CREATE",
      undefined,
      screenT,
    );
    const [dispute] = auditChanges(
      { dispute_type: "DAMAGED" },
      "CREATE",
      undefined,
      screenT,
    );

    expect(maintenance.to).toBe(plEquipment.maintenance.type_repair);
    expect(dispute.to).toBe(plEquipment.attestation.disputeType.DAMAGED);
  });

  it("names how an inspection ended as the recording form does", () => {
    const [change] = auditChanges(
      { inspection_result: "FAILED" },
      "CREATE",
      undefined,
      screenT,
    );

    expect(change.to).toBe(plEquipment.inspections.failed);
  });

  it("names the subject of a configuration row, not its code", () => {
    const interpolating = ((key: string, opts?: Record<string, unknown>) =>
      (
        (screenT as unknown as (k: string, o?: unknown) => string)(key, opts) ||
        ""
      ).replace(
        "{{target}}",
        String(opts?.target),
      )) as unknown as typeof screenT;
    const read = (subject: string) =>
      auditChanges(
        { name: "purchase_orders", subject },
        "UPDATE",
        undefined,
        interpolating,
      )[0]?.to;

    expect(read("reorder-rule")).toBe(
      plCommon.settings.audit.subjects.reorderRule,
    );
    expect(read("pricelist")).toBe(plCommon.settings.audit.subjects.pricelist);
    expect(read("workflow:purchase_order")).toBe(
      "Przepływ akceptacji: " + plApprovals.workflows.targetType_purchase_order,
    );
    // A subject nobody has a word for stays as written.
    expect(read("something-new")).toBe("something-new");
  });

  it("reads an AI binding's purpose by the label its module gave it", () => {
    const withLabel = namespacedT({
      common: plCommon,
      vision: { ai: { purposeLabel: "Odczyt produktu ze zdjęcia" } },
    });
    const [purpose] = auditChanges(
      {
        purpose: "vision.extract",
        purpose_label_key: "vision:ai.purposeLabel",
      },
      "UPDATE",
      undefined,
      withLabel,
    );

    expect(purpose.to).toBe("Odczyt produktu ze zdjęcia");
    expect(
      auditChanges(
        {
          purpose: "vision.extract",
          purpose_label_key: "vision:ai.purposeLabel",
        },
        "UPDATE",
        undefined,
        withLabel,
      ).map((change) => change.path),
    ).not.toContain("purpose_label_key");
  });

  it("calls the list of a purchase order's lines lines, and a count a count", () => {
    const list = auditFieldTitles("purchase_order", undefined, {
      before: { lines: [{ name: "Mąka" }] },
      after: { lines: [{ name: "Cukier" }] },
    });
    const count = auditFieldTitles("document", undefined, {
      before: { lines: 2 },
      after: { lines: 3 },
    });

    const common = namespacedT({ common: plCommon });
    const inCommon = ((key: string, opts?: { defaultValue?: string }) =>
      (common as unknown as (k: string, o?: unknown) => string)(
        `common:${key}`,
        opts,
      )) as unknown as typeof screenT;
    expect(auditFieldLabel("lines", inCommon, list)).toBe(
      plCommon.settings.audit.fields.order_lines,
    );
    expect(auditFieldLabel("lines", inCommon, count)).toBe(
      plCommon.settings.audit.fields.line_count,
    );
  });

  it("names a system field the way the field builder does", () => {
    const [change] = auditChanges(
      {
        field_definitions: [
          { key: "cut_type", type: "text", label: "Cut type", is_system: true },
        ],
      },
      "HARD_DELETE",
      undefined,
      screenT,
    );

    expect(change.to).toContain(plItems.fields.cut_type);
    expect(change.to).not.toContain("Cut type");
  });

  it("says a reordered field list was reordered, not as JSON", () => {
    const a = { key: "a", type: "text", label: "A" };
    const b = { key: "b", type: "text", label: "B" };
    const [change] = auditChanges(
      {
        before: { field_definitions: [a, b] },
        after: { field_definitions: [b, a] },
      },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(change.to).toBe(plCommon.settings.audit.fieldDefinitions.reordered);
  });
});

describe("auditChanges equipment records", () => {
  const screenT = namespacedT({
    common: plCommon,
    equipment: plEquipment,
    modules: plModules,
  });

  it("names a category's module instead of its tag", () => {
    const changes = auditChanges(
      {
        name: "Wiertarki",
        context_tag: "equipment",
        field_definitions: [],
      },
      "CREATE",
      undefined,
      screenT,
    );

    // An empty list of fields is not a line of its own.
    expect(changes).toEqual([
      {
        path: "context_tag",
        from: null,
        to: plModules.modules.equipment.name,
      },
    ]);
  });

  it("calls an asset's notes what the asset form calls them", () => {
    expect(auditFieldLabel("meta_data.equipment.notes", screenT)).toBe("Uwagi");
    // Other records keep the journal's own word.
    expect(auditFieldLabel("notes", catalogueT(plCommon))).toBe("Notatki");
  });
});

describe("an approval threshold in the journal", () => {
  it("is written as money, in the currency recorded beside it", () => {
    const [threshold, ...rest] = auditChanges(
      {
        name: "warehouse",
        currency: "EUR",
        before: { approval_threshold: null },
        after: { approval_threshold: "1000.00" },
      },
      "UPDATE",
      undefined,
      t,
    );

    expect(threshold.from).toBe("—");
    expect(threshold.to).toContain("€");
    expect(threshold.to).toContain("1,000.00");
    // The currency is how the figure reads, not a line of its own.
    expect(rest).toEqual([]);
  });
});

describe("the configuration a module's row is about", () => {
  const catalogue = namespacedT({ common: plCommon });
  const screenT: TranslateFn = (key, options) =>
    catalogue(key, options).replace("{{name}}", String(options?.name ?? ""));
  const subjectOf = (subject: string) =>
    auditChanges({ subject }, "UPDATE", undefined, screenT)[0].to;

  it("is read in words, whichever writer coded it", () => {
    expect(subjectOf("profile")).toBe("Ustawienia dokumentów");
    expect(subjectOf("settings")).toBe("Ustawienia modułu");
    expect(subjectOf("profile-preset:PL Magazyn")).toBe(
      "Zestaw ustawień dokumentów: PL Magazyn",
    );
    expect(subjectOf("type-config:PZ")).toBe("Typ dokumentu: PZ");
  });
});

describe("a price in the journal", () => {
  it("is written with the currency the entry carries", () => {
    const [price, ...rest] = auditChanges(
      {
        before: { purchase_price: "1200.000000", currency: "EUR" },
        after: { purchase_price: "950.500000", currency: "EUR" },
      },
      "UPDATE",
    );

    expect(price.from).toContain("€");
    expect(price.from).toContain("1,200.00");
    expect(price.to).toContain("950.50");
    // The currency did not move, so it is not a line of its own.
    expect(rest).toEqual([]);
  });

  it("stays a bare number in an entry written without a currency", () => {
    const [price] = auditChanges(
      {
        before: { purchase_price: "10.500000" },
        after: { purchase_price: "12.500000" },
      },
      "UPDATE",
    );

    expect(price.to).not.toMatch(/[€$£]/);
  });
});

describe("a quantity and a typed price in the journal", () => {
  it("carries the unit the entry names, on both sides of a change", () => {
    const [quantity, ...rest] = auditChanges(
      {
        before: { quantity: "1.000" },
        after: { quantity: "0.600" },
        quantity_unit: "kg",
      },
      "QUANTITY_CHANGE",
      undefined,
      t,
    );

    expect(quantity.from).toBe("1 kg");
    expect(quantity.to).toBe("0.6 kg");
    // The unit is read with the figure, not as a line of its own.
    expect(rest).toEqual([]);
  });

  it("reads a part of a piece in the piece's own measure, as the list does", () => {
    // 30 g taken from a 200 g pack: the record holds 1 → 0.85 piece, and the
    // product list shows 170 g, so the journal says grams for the part.
    const [quantity, ...rest] = auditChanges(
      {
        before: { quantity: "1.000" },
        after: { quantity: "0.850" },
        quantity_unit: "pcs",
        piece_measure: "200",
        piece_measure_unit: "g",
      },
      "QUANTITY_CHANGE",
      undefined,
      t,
    );

    expect(quantity.from).toBe("1 pcs");
    expect(quantity.to).toBe("170 g");
    // The measure is read with the figure, not as a line of its own.
    expect(rest).toEqual([]);
  });

  it("keeps the unit when the entry names no piece measure", () => {
    const [quantity] = auditChanges(
      {
        before: { quantity: "1.000" },
        after: { quantity: "0.850" },
        quantity_unit: "pcs",
      },
      "QUANTITY_CHANGE",
      undefined,
      t,
    );

    expect(quantity.to).toBe("0.85 pcs");
  });

  it("carries the unit of a run's planned quantity", () => {
    const changes = auditChanges(
      { status: "DRAFT", planned_qty: "2.000", quantity_unit: "kg" },
      "CREATE",
      undefined,
      t,
    );

    expect(changes.map((change) => change.to)).toEqual(["DRAFT", "2 kg"]);
  });

  it("words a record's divided stock cost, with units and the other record's name", () => {
    const changes = auditChanges(
      {
        name: "Oil",
        cost_layers_split: true,
        kept_quantity: "3.000",
        whole_quantity: "10.000",
        quantity_unit: "kg",
        remainder_item_id: "0b0e9a52-6a4b-4f0e-9a55-1c2d3e4f5a6b",
        remainder_item_name: "Oil",
      },
      "UPDATE",
      undefined,
      namespacedT({ common: enCommon }),
      "item",
    );

    expect(
      changes.map(
        ({ path, to }) =>
          `${auditFieldLabel(path, catalogueT(enCommon))}: ${to}`,
      ),
    ).toEqual([
      "Stock cost divided: Yes",
      "Quantity in this record: 3 kg",
      "Quantity before the split: 10 kg",
      "Record with the remainder: Oil",
    ]);
  });

  it("carries the unit of an ingredient's quantity per batch", () => {
    const changes = auditChanges(
      {
        before: { qty_per_batch: "0.2000" },
        after: { qty_per_batch: "99.0000" },
        quantity_unit: "kg",
      },
      "UPDATE",
      undefined,
      t,
    );

    expect([changes[0].from, changes[0].to]).toEqual(["0.2 kg", "99 kg"]);
  });

  it("writes a typed price as money per unit, one change from old to new", () => {
    const changes = auditChanges(
      {
        typed_unit_price_before: "1.500000",
        typed_unit_price_after: "0.026700",
        price_currency: "EUR",
        price_unit: "g",
      },
      "UPDATE",
      undefined,
      t,
    );

    expect(changes).toEqual([
      {
        path: "typed_unit_price",
        from: "€1.50 / g",
        to: "€0.0267 / g",
      },
    ]);
  });

  it("writes a first typed price without an old one", () => {
    const changes = auditChanges(
      {
        typed_unit_price_before: null,
        typed_unit_price_after: "0.026700",
        price_currency: "EUR",
        price_unit: "g",
      },
      "UPDATE",
      undefined,
      t,
    );

    expect(changes).toEqual([
      { path: "typed_unit_price", from: null, to: "€0.0267 / g" },
    ]);
  });

  it("writes a new product's purchase price with the currency it came in", () => {
    const changes = auditChanges(
      {
        name: "Butter",
        purchase_price: "12.500000",
        currency: "EUR",
      },
      "CREATE",
      undefined,
      t,
    );

    expect(changes).toEqual([
      { path: "purchase_price", from: null, to: "€12.50" },
    ]);
  });

  const volume = [buildVolumeUnits()];
  const priceLine = (snapshot: unknown) =>
    auditChanges(snapshot, "UPDATE", undefined, t, "item", volume).filter(
      (change) => change.path !== "name",
    );

  it("quotes a new product's millilitre price per litre", () => {
    expect(
      priceLine({
        purchase_price: "0.160000",
        currency: "EUR",
        quantity_unit: "ml",
      }),
    ).toEqual([{ path: "purchase_price", from: null, to: "€160.00 / l" }]);
  });

  it("quotes both sides of a price edit per litre", () => {
    expect(
      priceLine({
        before: {
          purchase_price: "0.00016",
          currency: "EUR",
          price_unit: "ml",
        },
        after: { purchase_price: "0.16", currency: "EUR", price_unit: "ml" },
      }),
    ).toEqual([
      { path: "purchase_price", from: "€0.16 / l", to: "€160.00 / l" },
    ]);
  });

  it("reads each side in its own unit, with no line for the unit of a price", () => {
    expect(
      priceLine({
        before: {
          purchase_price: "0.00016",
          currency: "EUR",
          price_unit: "ml",
        },
        after: { purchase_price: "150", currency: "EUR", price_unit: "l" },
      }),
    ).toEqual([
      { path: "purchase_price", from: "€0.16 / l", to: "€150.00 / l" },
    ]);
  });

  it("guesses no unit for an edit that recorded none", () => {
    expect(
      priceLine({
        before: { purchase_price: "0.00016", currency: "EUR" },
        after: { purchase_price: "0.16", currency: "EUR" },
      }),
    ).toEqual([{ path: "purchase_price", from: "€0.00016", to: "€0.16" }]);
  });

  it("writes a batch's total cost with its currency, not the currency as a line", () => {
    const changes = auditChanges(
      {
        name: "PR/2026/0001",
        total_cost: "25.40",
        currency: "EUR",
      },
      "UPDATE",
      undefined,
      t,
    );

    expect(changes).toEqual([{ path: "total_cost", from: null, to: "€25.40" }]);
  });
});

describe("the sales journal reads in the reader's words", () => {
  const screenT = namespacedT({ common: plCommon });
  const salesKeys = [
    "act",
    "confirmed",
    "customer_reference",
    "delivery_address",
    "discount_percent",
    "dispatch_location_id",
    "exchange_rate",
    "external_invoice_number",
    "min_shelf_life_percent",
    "origin",
    "payment_terms_days",
    "price_list_id",
    "promised_date",
    "rule_percent",
    "row_id",
    "standing_as_offer",
    "standing_order",
    "urgent",
    "valid_until",
  ];

  it.each([
    ["en", enCommon],
    ["pl", plCommon],
    ["de", deCommon],
    ["fr", frCommon],
    ["es", esCommon],
    ["pt", ptCommon],
  ])("names every sales field in %s", (_language, catalog) => {
    for (const key of salesKeys) {
      expect(
        auditFieldLabel(key, catalogueT(catalog)),
        `${_language}: ${key}`,
      ).not.toBe(key);
    }
  });

  it("hides the act the Action column words", () => {
    const changes = auditChanges(
      { number: "ZK/2026/001", act: "close", status: "CLOSED" },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes.map((change) => change.path)).toEqual(["status"]);
    expect(JSON.stringify(changes)).not.toContain("close");
  });

  it("words the scope of a price and how an order came in", () => {
    const changes = auditChanges(
      { scope: "base", origin: "imported" },
      "CREATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "scope", from: null, to: "Ceny bazowe" },
      { path: "origin", from: null, to: "Zaimportowane" },
    ]);
  });

  it.each([
    ["en", enCommon],
    ["pl", plCommon],
    ["de", deCommon],
    ["fr", frCommon],
    ["es", esCommon],
    ["pt", ptCommon],
  ])("names a hand-typed order in %s", (language, catalog) => {
    const word = (
      catalog as {
        settings: { audit: { values: Record<string, string> } };
      }
    ).settings.audit.values.origin_typed;
    expect(word, `${language}: origin_typed`).toBeTruthy();
    expect(word, `${language}: origin_typed`).not.toBe("typed");

    const changes = auditChanges(
      { origin: "typed" },
      "CREATE",
      undefined,
      namespacedT({ common: catalog }),
    );

    expect(changes).toEqual([{ path: "origin", from: null, to: word }]);
  });

  it("reads a comma-joined list of fields through the catalogue", () => {
    const changes = auditChanges(
      {
        name: "Café Aroma",
        fields: "delivery_address,payment_terms_days",
      },
      "UPDATE",
      undefined,
      catalogueT(plCommon),
    );

    expect(changes).toEqual([
      {
        path: "fields",
        from: null,
        to: "Adres dostawy, Dni na zapłatę",
      },
    ]);
  });

  it("names the price list on both sides of a terms change", () => {
    const changes = auditChanges(
      {
        before: { price_list_id: "a", price_list_name: "Cafés" },
        after: { price_list_id: "b", price_list_name: "Bulk" },
      },
      "UPDATE",
      undefined,
      screenT,
    );

    expect(changes).toEqual([
      { path: "price_list_id", from: "Cafés", to: "Bulk" },
    ]);
  });
});

describe("a document's entry about one of its products", () => {
  it("shows the product as what changed, and the number as the target", () => {
    const snapshot = { number: "OUT/2026/003", name: "Butter Extra 82%" };

    expect(snapshotIdentity(snapshot, "document")).toBe("OUT/2026/003");
    expect(
      auditChanges(snapshot, "UPDATE", undefined, undefined, "document"),
    ).toEqual([{ path: "name", from: null, to: "Butter Extra 82%" }]);
  });
});

describe("the rentals' entries", () => {
  const plT = namespacedT({ common: plCommon, rentals: plRentals });
  const SCREEN = "8d937145-0000-4000-8000-000000000000";

  it.each([
    [
      "the names recorded with it",
      [
        { name: "Ekran 2 m #1", quantity: 1, item_id: SCREEN, model: null },
        { name: "Statyw", quantity: 2, item_id: null, model: "Statyw" },
      ],
    ],
    [
      "the page's name for a unit recorded by id alone",
      [
        { item_id: SCREEN, model: null, quantity: 1 },
        { item_id: null, model: "Statyw", quantity: 2 },
      ],
    ],
  ])("lists a kit's equipment by %s", (_, members) => {
    const changes = auditChanges(
      { name: "QA loan kit", code: "KIT-1", members },
      "CREATE",
      (id, kind) => (id === SCREEN && kind === "item" ? "Ekran 2 m #1" : null),
      plT,
      "rental_kit",
    );

    expect(changes).toEqual([
      { path: "code", from: null, to: "KIT-1" },
      { path: "members", from: null, to: "Ekran 2 m #1 × 1; Statyw × 2" },
    ]);
  });

  it("shortens the id of a unit nobody can name any more", () => {
    const [change] = auditChanges(
      { members: [{ item_id: SCREEN, model: null, quantity: 1 }] },
      "CREATE",
      undefined,
      plT,
      "rental_kit",
    );

    expect(change.to).toBe("8d937145 × 1");
  });

  it("words who set a block, and leaves another writer's source alone", () => {
    const sourceOf = (source: string) =>
      auditChanges({ source }, "CREATE", undefined, plT)[0].to;

    expect(sourceOf("MANUAL")).toBe("Ręczna");
    expect(sourceOf("openfoodfacts")).toBe("openfoodfacts");
  });

  it("calls a kit's members and a block's unit equipment", () => {
    const equipment = "settings.audit.fields.rental_equipment";

    expect(auditFieldTitles("rental_kit")?.members).toBe(equipment);
    expect(auditFieldTitles("rental_block")?.item_id).toBe(equipment);
  });

  it("titles a buffer rule by its model or its category", () => {
    const DAIRY = "1a1d1d1d-0000-4000-8000-000000000000";
    const title = (snapshot: Record<string, unknown>) =>
      bufferRuleTitle(
        "rental_buffer_rule",
        snapshot,
        (_, kind) => (kind === "category" ? "Nabiał dziś" : null),
        plT,
      );

    expect(title({ model: "Statyw", category_id: null })).toBe("Statyw");
    expect(title({ model: null, category_id: DAIRY })).toBe("Nabiał dziś");
    // What the entry recorded wins over what the category is called now.
    expect(
      title({ model: null, category_id: DAIRY, category_name: "Sery" }),
    ).toBe("Sery");
    expect(title({ model: null })).toBeNull();
  });
});

describe("a record inside an entry", () => {
  const commonT = namespacedT({ common: plCommon });
  // `auditFieldLabel` asks the page's own namespace.
  const plT = ((key: string, opts?: { defaultValue?: string }) =>
    key.includes(":")
      ? commonT(key, opts)
      : catalogueT(plCommon)(key, opts)) as typeof commonT;
  const SHELF = "67d57628-0000-4000-8000-000000000000";

  it("reads as its fields, a reference by its name", () => {
    expect(
      formatAuditValue(
        {
          storage_location_id: SHELF,
          storage_location_name: "Regał A",
          reason: "Przegląd",
          notes: null,
        },
        undefined,
        plT,
      ),
    ).toBe("Miejsce: Regał A, Powód: Przegląd");
  });

  it("is told apart from the next one in a list", () => {
    expect(
      formatAuditValue(
        [{ reason: "A", quantity: "2.000" }, { reason: "B" }],
        undefined,
        plT,
      ),
    ).toBe("Powód: A, Ilość: 2; Powód: B");
  });

  it("names its fields as stored while no catalogue is loaded", () => {
    expect(formatAuditValue({ reason: "A" })).toBe("reason: A");
    expect(formatAuditValue({})).toBe("—");
  });

  it("is no line of its own while it holds nothing", () => {
    expect(
      auditChanges({ meta_data: {}, reason: "A" }, "CREATE", undefined, plT),
    ).toEqual([{ path: "reason", from: null, to: "A" }]);
  });

  it("keeps the id that tells one line or answer from another", () => {
    expect(
      auditChanges(
        { line_id: SHELF, response_id: SHELF },
        "UPDATE",
        undefined,
        plT,
      ).map(({ path, to }) => [path, to]),
    ).toEqual([
      ["line_id", "67d57628"],
      ["response_id", "67d57628"],
    ]);
  });
});
