import { afterEach, expect, it, vi } from "vitest";

import { downloadBlob } from "./downloadBlob";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps a file's address good until the next file is saved", () => {
  const revokeObjectURL = vi.fn();
  const createObjectURL = vi
    .fn()
    .mockReturnValueOnce("blob:1")
    .mockReturnValueOnce("blob:2");
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

  downloadBlob(new Blob(["1"]), "1.pdf");
  expect(revokeObjectURL).not.toHaveBeenCalled();

  downloadBlob(new Blob(["2"]), "2.pdf");
  expect(revokeObjectURL.mock.calls).toEqual([["blob:1"]]);
});
