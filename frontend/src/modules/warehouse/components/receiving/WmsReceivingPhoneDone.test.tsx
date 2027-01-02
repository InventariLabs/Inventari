import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import WmsReceivingPhoneDone from "./WmsReceivingPhoneDone";

const state = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => state.navigate,
}));

vi.mock("@/modules/warehouse/hooks/useDocuments", () => ({
  useCompleteDocument: () => ({
    mutate: vi.fn(),
    data: undefined,
    isError: true,
    error: {
      isAxiosError: true,
      response: {
        status: 400,
        data: {
          detail: {
            message: "Other receipts hold the quantity.",
            documents: [{ id: "doc-2", number: "IN/2027/004", type: "IN" }],
          },
        },
      },
    },
  }),
}));

describe("WmsReceivingPhoneDone", () => {
  it("links the documents that stand in the way of posting, and closes over them", async () => {
    const onClose = vi.fn();
    render(
      <WmsReceivingPhoneDone
        documentId="doc-1"
        lines={[]}
        onClose={onClose}
        onPosted={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("link", { name: /IN\/2027\/004/ }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(state.navigate).toHaveBeenCalledWith("/warehouse/documents/doc-2");
  });
});
