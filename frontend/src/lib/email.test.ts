import { describe, expect, it } from "vitest";
import { emailFieldError } from "./email";

describe("emailFieldError", () => {
  it("asks for an address when there is none", () => {
    expect(emailFieldError("  ")).toBe("emailRequired");
  });

  it("refuses a string with no at sign or nothing around it", () => {
    for (const value of ["jan.zolkiewski", "jan@", "@example.com", "a b@c"]) {
      expect(emailFieldError(value)).toBe("emailInvalid");
    }
  });

  it("takes an intranet address with no dot, as the server does", () => {
    expect(emailFieldError("admin@localhost")).toBeNull();
    expect(emailFieldError(" jan@example.com ")).toBeNull();
  });
});
