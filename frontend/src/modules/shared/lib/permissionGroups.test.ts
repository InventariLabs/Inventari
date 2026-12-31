// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  groupState,
  matchPermissions,
  permissionGroups,
  type ListedPermission,
} from "./permissionGroups";

const perm = (key: string): ListedPermission => ({
  key,
  label_key: `permissions:${key}`,
  description_key: null,
});

const CATALOG = {
  system: [perm("items:read"), perm("items:write")],
  modules: [
    { module: "warehouse", permissions: [perm("warehouse:read")] },
    { module: "vision", permissions: [] },
  ],
};

describe("permissionGroups", () => {
  it("puts the system group first and one group per module", () => {
    expect(permissionGroups(CATALOG).map((g) => g.id)).toEqual([
      "system",
      "warehouse",
    ]);
  });

  it("files the partners permissions under Partners, not under the system group", () => {
    const catalog = {
      system: [
        perm("items:read"),
        perm("partners:read"),
        perm("partners:write"),
      ],
      modules: [{ module: "warehouse", permissions: [perm("warehouse:read")] }],
    };

    const groups = permissionGroups(catalog);

    expect(groups.map((g) => g.id)).toEqual([
      "system",
      "partners",
      "warehouse",
    ]);
    expect(
      groups.find((g) => g.id === "system")?.permissions.map((p) => p.key),
    ).toEqual(["items:read"]);
    expect(groups.find((g) => g.id === "partners")).toMatchObject({
      module: "partners",
    });
  });

  it("drops a module that declares no permission", () => {
    // An empty accordion promises content that is not behind it.
    expect(permissionGroups(CATALOG).some((g) => g.id === "vision")).toBe(
      false,
    );
  });

  it("survives a catalog that has not loaded", () => {
    expect(permissionGroups(undefined)).toEqual([]);
  });
});

describe("groupState", () => {
  const [system] = permissionGroups(CATALOG);

  it("reports none, some and all", () => {
    expect(groupState(system, new Set())).toBe("none");
    expect(groupState(system, new Set(["items:read"]))).toBe("some");
    expect(groupState(system, new Set(["items:read", "items:write"]))).toBe(
      "all",
    );
  });
});

describe("matchPermissions", () => {
  const permissions = [perm("items:read"), perm("warehouse:write")];
  const labelOf = (p: ListedPermission) =>
    p.key === "items:read" ? "View products" : "Manage documents";

  it("matches the label a reader sees", () => {
    expect(matchPermissions(permissions, "produc", labelOf)).toEqual([
      permissions[0],
    ]);
  });

  it("matches the raw key, for whoever thinks in keys", () => {
    expect(matchPermissions(permissions, "warehouse:", labelOf)).toEqual([
      permissions[1],
    ]);
  });

  it("keeps the whole group when the term names the group", () => {
    expect(
      matchPermissions(permissions, "stock", labelOf, "Stock takes"),
    ).toEqual(permissions);
  });

  it("returns everything for an empty or blank term", () => {
    expect(matchPermissions(permissions, "   ", labelOf)).toHaveLength(2);
  });
});
