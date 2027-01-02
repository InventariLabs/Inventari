import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { useConfirmRefusalToast } from "./useConfirmRefusalToast";

const state = vi.hoisted(() => ({ navigate: vi.fn(), error: vi.fn() }));

vi.mock("sonner", () => ({ toast: { error: state.error } }));

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => state.navigate,
}));

vi.mock("@/hooks/useHasPermission", () => ({
  useHasPermission: () => false,
}));

const refusal = (documents?: object[]) => ({
  isAxiosError: true,
  response: {
    status: 400,
    data: {
      detail: {
        code: "VALIDATION_ERROR",
        message: "Other receipts hold the quantity.",
        documents,
      },
    },
  },
});

function toastRefusal(error: unknown) {
  const { result } = renderHook(() => useConfirmRefusalToast());
  result.current(error, "Failed to complete document");
}

describe("useConfirmRefusalToast", () => {
  beforeEach(() => {
    state.navigate.mockReset();
    state.error.mockReset();
  });

  it("links the documents the refusal names, a draft by what it is", async () => {
    toastRefusal(
      refusal([
        { id: "doc-1", number: "DRAFT-0123456789AF", type: "IN" },
        { id: "doc-2", number: "IN/2027/004", type: "IN" },
      ]),
    );

    const [message, options] = state.error.mock.calls[0] as [
      string,
      { description: ReactElement },
    ];
    expect(message).toBe("Other receipts hold the quantity.");
    render(options.description);
    expect(screen.getByRole("link", { name: /IN\/2027\/004/ })).toHaveAttribute(
      "href",
      "/warehouse/documents/doc-2",
    );

    await userEvent.click(screen.getByRole("link", { name: /89AF/ }));

    expect(state.navigate).toHaveBeenCalledWith("/warehouse/documents/doc-1");
  });

  it("says a refusal that names nothing as it stands", () => {
    toastRefusal(refusal());

    expect(state.error).toHaveBeenCalledWith(
      "Other receipts hold the quantity.",
    );
  });
});
