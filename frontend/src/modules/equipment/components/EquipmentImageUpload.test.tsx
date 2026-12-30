import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import EquipmentImageUpload from "./EquipmentImageUpload";

const { createObjectURL, revokeObjectURL } = URL;
let made = 0;
const revoked = vi.fn();

beforeEach(() => {
  made = 0;
  URL.createObjectURL = () => `blob:picture-${++made}`;
  URL.revokeObjectURL = revoked;
});

afterEach(() => {
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

const upload = (imageFile: File) => (
  <EquipmentImageUpload
    imageFile={imageFile}
    currentImageUrl={null}
    deleteImageFlag={false}
    onImageFileSet={vi.fn()}
    onDeleteImageFlagSet={vi.fn()}
  />
);

describe("EquipmentImageUpload", () => {
  it("lets go of a preview once another picture replaces it, and on leaving", () => {
    const first = new File(["a"], "a.png", { type: "image/png" });
    const second = new File(["b"], "b.png", { type: "image/png" });
    const { rerender, unmount } = render(upload(first));
    rerender(upload(first));
    expect(screen.getByRole("img")).toHaveAttribute("src", "blob:picture-1");

    rerender(upload(second));
    expect(revoked.mock.calls).toEqual([["blob:picture-1"]]);
    expect(screen.getByRole("img")).toHaveAttribute("src", "blob:picture-2");

    unmount();
    expect(revoked.mock.calls).toEqual([
      ["blob:picture-1"],
      ["blob:picture-2"],
    ]);
  });
});
