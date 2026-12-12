import { describe, expect, it } from "vitest";

import i18n from "@/i18n/config";

import { scopeLabel } from "../scopes";

describe("the name of a key scope", () => {
  it("says invoicing in the reader's words", async () => {
    await i18n.loadNamespaces("api_keys");

    expect(scopeLabel("sales_invoicing", i18n.t)).toBe("Invoicing");
  });
});
