import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import { emailFieldError } from "./email";

const t = ((key: string) => key) as unknown as TFunction;

describe("emailFieldError", () => {
  it("asks for an address when there is none", () => {
    expect(emailFieldError("  ", t)).toBe("auth:emailRequired");
  });

  it("refuses a string with no at sign or nothing around it", () => {
    for (const value of ["jan.zolkiewski", "jan@", "@example.com", "a b@c"]) {
      expect(emailFieldError(value, t)).toBe("auth:emailInvalid");
    }
  });

  it("takes an intranet address with no dot, as the server does", () => {
    expect(emailFieldError("admin@localhost", t)).toBeNull();
    expect(emailFieldError(" jan@example.com ", t)).toBeNull();
  });
});
