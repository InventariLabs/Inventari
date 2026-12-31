// @vitest-environment node
import { describe, expect, it } from "vitest";
import type {
  PermissionCatalog,
  PermissionDefinition,
  Role,
} from "@/modules/settings/hooks/useRoles";
import { permissionGroups } from "@/modules/shared/lib/permissionGroups";
import {
  invisiblePermissions,
  missingReads,
  summarizeRole,
} from "./rolePermissions";

const perm = (key: string): PermissionDefinition => ({
  key,
  label_key: `permissions:${key}`,
  description_key: null,
  default_roles: [],
});

const CATALOG: PermissionCatalog = {
  system: [perm("items:read"), perm("items:write")],
  modules: [
    { module: "warehouse", permissions: [perm("warehouse:read")] },
    { module: "vision", permissions: [] },
  ],
};

const role = (permissions: string[]): Role => ({
  id: "r1",
  organization_id: "org-1",
  name: "Warehouse",
  permissions,
  is_system: false,
  created_at: null,
  member_count: 0,
});

describe("summarizeRole", () => {
  const groups = permissionGroups(CATALOG);

  it("names the areas the role touches, in catalog order", () => {
    expect(
      summarizeRole(role(["warehouse:read", "items:read"]), groups),
    ).toEqual({ count: 2, areas: ["system", "warehouse"] });
  });

  it("counts every permission, including ones no group offers", () => {
    expect(summarizeRole(role(["items:read", "gone:key"]), groups).count).toBe(
      2,
    );
  });

  it("names nothing for a role that grants nothing", () => {
    expect(summarizeRole(role([]), groups).areas).toEqual([]);
  });
});

describe("invisiblePermissions", () => {
  const groups = permissionGroups(CATALOG);

  it("finds keys no group offers", () => {
    // A module was switched off. The editor has no checkbox for its keys, so
    // it must carry them: rebuilding the set from the visible boxes alone
    // would revoke access nobody touched.
    expect(
      invisiblePermissions(new Set(["items:read", "maker:write"]), groups),
    ).toEqual(["maker:write"]);
  });

  it("finds none when every key has a home", () => {
    expect(invisiblePermissions(new Set(["items:read"]), groups)).toEqual([]);
  });
});

describe("missingReads", () => {
  const groups = permissionGroups({
    system: [perm("items:read"), perm("locations:read")],
    modules: [
      {
        module: "stock_takes",
        requires: ["items", "locations"],
        permissions: [perm("stock_takes:read"), perm("stock_takes:write")],
      },
    ],
  });

  it("names the reads a granted module's screens list but the role lacks", () => {
    const missing = missingReads(
      new Set(["stock_takes:read", "stock_takes:write"]),
      groups,
    );

    expect(missing.map((p) => p.key)).toEqual(["items:read", "locations:read"]);
  });

  it("names the module's own read when only its actions are granted", () => {
    const missing = missingReads(
      new Set(["stock_takes:write", "items:read", "locations:read"]),
      groups,
    );

    expect(missing.map((p) => p.key)).toEqual(["stock_takes:read"]);
  });

  it("says nothing when every read is held, or the module is not granted", () => {
    expect(
      missingReads(
        new Set(["stock_takes:read", "items:read", "locations:read"]),
        groups,
      ),
    ).toEqual([]);
    expect(missingReads(new Set(["items:read"]), groups)).toEqual([]);
  });
});
