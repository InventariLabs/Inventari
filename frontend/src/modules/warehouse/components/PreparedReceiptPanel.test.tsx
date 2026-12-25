import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { documentLine, warehouseDocument } from "@/test/factories/documents";
import { tFor } from "@/test/mocks/i18n";
import { server } from "@/test/mocks/server";
import { renderWithProviders } from "@/test/utils";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import { PreparedReceiptPanel } from "./PreparedReceiptPanel";

let canWrite = true;
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => canWrite,
  useCanManage: () => false,
}));

const t = tFor("warehouse");
const on = { approve: vi.fn(), correct: vi.fn(), reject: vi.fn() };

function show(over: Partial<WarehouseDocument> = {}, sendsForApproval = false) {
  return renderWithProviders(
    <PreparedReceiptPanel
      waits
      doc={warehouseDocument({
        created_by_assistant: true,
        created_by_name: "Invoice reader",
        lines: [
          documentLine({ id: "l1", product_template_id: "p1" }),
          documentLine({ id: "l2", product_template_id: "p2" }),
        ],
        ...over,
      })}
      sendsForApproval={sendsForApproval}
      onApprove={on.approve}
      onCorrect={on.correct}
      onReject={on.reject}
    />,
  );
}
const button = (name: string) =>
  screen.getByRole("button", { name: t(`preparedReceipt.${name}`) });

beforeEach(() => {
  canWrite = true;
  vi.clearAllMocks();
});

describe("PreparedReceiptPanel", () => {
  it("names who prepared the draft and takes one answer for all its lines", async () => {
    show();
    expect(
      screen.getByRole("heading", { name: /Invoice reader/ }),
    ).toBeInTheDocument();

    await userEvent.click(button("approve"));
    expect(on.approve).toHaveBeenCalledOnce();
    await userEvent.click(button("reject"));
    expect(on.reject).toHaveBeenCalledOnce();
    await userEvent.click(button("correct"));
    expect(on.correct).toHaveBeenCalledOnce();
  });

  it("counts the lines without a product and holds the approval until they have one", () => {
    show({
      lines: [
        documentLine({ id: "l1", product_template_id: "p1" }),
        documentLine({ id: "l2", product_template_id: null, item_id: null }),
      ],
    });
    expect(
      screen.getByText(t("preparedReceipt.unmatched", { count: 1 })),
    ).toBeInTheDocument();
    expect(button("approve")).toBeDisabled();
    expect(button("correct")).toBeEnabled();
  });

  it("does not call the press an approval where it only sends the draft on", () => {
    show({}, true);
    expect(
      screen.getByRole("button", { name: t("actions.sendForApproval") }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: t("preparedReceipt.approve") }),
    ).toBeNull();
  });

  it("takes a waiting receipt back before opening it for correction", async () => {
    const asked: string[] = [];
    server.use(
      http.post("*/api/v1/approvals/documents/:id/take-back", ({ params }) => {
        asked.push(String(params.id));
        expect(on.correct).not.toHaveBeenCalled();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    show({ status: "PENDING_APPROVAL" });
    // The approver answers in the approval card, not here.
    expect(screen.getAllByRole("button")).toHaveLength(1);

    await userEvent.click(button("correct"));
    await waitFor(() => expect(on.correct).toHaveBeenCalledOnce());
    expect(asked).toEqual(["doc-1"]);
  });

  it("keeps the form closed when the receipt could not be taken back", async () => {
    let answered = false;
    server.use(
      http.post("*/api/v1/approvals/documents/:id/take-back", () => {
        answered = true;
        return HttpResponse.json({ detail: "no" }, { status: 409 });
      }),
    );
    show({ status: "PENDING_APPROVAL" });
    await userEvent.click(button("correct"));
    await waitFor(() => expect(answered).toBe(true));
    await waitFor(() => expect(button("correct")).toBeEnabled());
    expect(on.correct).not.toHaveBeenCalled();
  });

  it("lets a reader without the right to write see it and decide nothing", () => {
    canWrite = false;
    show();
    expect(screen.getByTestId("prepared-receipt")).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
