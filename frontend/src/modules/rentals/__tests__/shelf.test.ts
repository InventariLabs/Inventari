import { describe, expect, it } from "vitest";

import type { Booking } from "../api/rentals";
import { pickDay, PRESETS, type Period } from "../lib/period";
import {
  linesOf,
  mostOf,
  payloadOf,
  shelfOf,
  shownThings,
  thingByCode,
  ALL_TAB,
  KITS_TAB,
  lineFor,
} from "../lib/shelf";
import {
  catalogueOf,
  kitEntry,
  modelEntry,
  unit,
} from "@/test/factories/catalogue";

const shelf = shelfOf(
  catalogueOf([
    modelEntry("Drill", [
      unit("u1", "Drill #1", { serial_number: "SN-100" }),
      unit("u2", "Drill #2", { asset_tag: "TAG-7" }),
      unit("u3", "Old hammer drill", { free: false }),
    ]),
    kitEntry("k1", "Garden kit", { free: 2, total: 2, code: "KIT-9" }),
  ]),
);
const drill = shelf.byId.get("model:Drill")!;
const names = (search: string, tab = ALL_TAB) =>
  shownThings(shelf, search, tab, []).map((thing) => thing.name);

describe("the shelf", () => {
  it("is searched by name, and by a unit's own name where the model's differs", () => {
    expect(names("drill")).toEqual(["Drill"]);
    expect(names("hammer")).toEqual(["Old hammer drill"]);
    expect(names("tag-7")).toEqual(["Drill #2"]);
    expect(names("", KITS_TAB)).toEqual(["Garden kit"]);
  });

  it("takes the thing a whole code names", () => {
    expect(thingByCode(shelf, " sn-100 ")?.id).toBe("asset:u1");
    expect(thingByCode(shelf, "kit-9")?.id).toBe("kit:k1");
    expect(thingByCode(shelf, "sn-1")).toBeUndefined();
  });

  it("keeps a unit chosen by its label in front, to be taken off again", () => {
    const line = lineFor(thingByCode(shelf, "SN-100")!);

    expect(
      shownThings(shelf, "", ALL_TAB, [line]).map((thing) => thing.name),
    ).toEqual(["Drill #1", "Drill", "Garden kit"]);
  });

  it("counts a unit chosen by its label against its model", () => {
    const single = lineFor(thingByCode(shelf, "SN-100")!);

    expect(mostOf(shelf, drill, [])).toBe(2);
    expect(mostOf(shelf, drill, [single])).toBe(1);
    expect(
      mostOf(shelf, shelf.byId.get("asset:u2")!, [
        { ...lineFor(drill), quantity: 2 },
      ]),
    ).toBe(0);
  });

  it("asks about a kit taken twice as two lines of one", () => {
    const kit = { ...lineFor(shelf.byId.get("kit:k1")!), quantity: 2 };

    expect(payloadOf([kit]).map((line) => line.payload)).toEqual([
      { kit_id: "k1", quantity: 1 },
      { kit_id: "k1", quantity: 1 },
    ]);
  });

  it("reads a booking's kit members back as the kits that were taken", () => {
    const member = (model: string): Booking["lines"][number] => ({
      id: model,
      item_id: null,
      item_name: null,
      model,
      quantity: 1,
      resolved_count: 1,
      kit_id: "k1",
      kit_name: "Garden kit",
      units: [],
    });
    const lines = [
      member("Drill"),
      member("Saw"),
      member("Drill"),
      member("Saw"),
    ];

    expect(linesOf({ lines })).toMatchObject([
      { kind: "kit", kitId: "k1", quantity: 2 },
    ]);
  });
});

describe("the period presets", () => {
  // A Tuesday.
  const period: Period = {
    startDate: "2021-03-02",
    startTime: "09:00",
    endDate: "2021-03-04",
    endTime: "16:00",
  };
  const preset = (key: string, from = period) =>
    PRESETS.find((one) => one.key === key)!.of(from);

  it("counts from the pickup and returns at the hour it was taken", () => {
    expect(preset("oneDay")).toMatchObject({
      startDate: "2021-03-02",
      endDate: "2021-03-03",
      endTime: "09:00",
    });
    expect(preset("week").endDate).toBe("2021-03-09");
  });

  it("puts a weekend from the Friday on or after the pickup to Monday", () => {
    expect(preset("weekend")).toMatchObject({
      startDate: "2021-03-05",
      endDate: "2021-03-08",
    });
    expect(
      preset("weekend", { ...period, startDate: "2021-03-05" }).startDate,
    ).toBe("2021-03-05");
  });

  it("sets an emptied pickup first, also when the return is awaited", () => {
    expect(
      pickDay({ ...period, startDate: "" }, "2021-03-01", true),
    ).toMatchObject({ period: { startDate: "2021-03-01" }, picking: true });
  });

  it("starts again when the second day pressed cannot close the period", () => {
    expect(pickDay(period, "2021-03-01", true)).toMatchObject({
      period: { startDate: "2021-03-01", endDate: "2021-03-02" },
      picking: true,
    });
  });
});
