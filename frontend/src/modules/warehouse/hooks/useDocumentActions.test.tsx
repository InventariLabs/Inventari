import { describe, expect, it, vi, type Mock } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { toast } from "sonner";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import { useDocumentActions } from "./useDocumentActions";

// Where Execute leads asks the picking session; these tests are about the
// actions, so no session is open.
vi.mock("@/modules/warehouse/hooks/useDocumentScanSession", () => ({
  useDocumentScanSession: () => ({ data: null, isPending: false }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const routerWrapper = ({ children }: { children: ReactNode }) => (
  <BrowserRouter>{children}</BrowserRouter>
);

function makeMutations() {
  return {
    confirmMutate: vi.fn(),
    postNowMutate: vi.fn(),
    completeMutate: vi.fn(),
    cancelMutate: vi.fn(),
    deleteMutate: vi.fn(),
    undoMutate: vi.fn(),
  };
}

const mutationShape = (mutate: Mock) => ({
  mutate,
  isPending: false,
});

function renderActions(
  docStatus?: string,
  doc?: Parameters<typeof useDocumentActions>[0]["doc"],
) {
  const m = makeMutations();
  const utils = renderHook(
    () =>
      useDocumentActions({
        docId: "doc-1",
        doc,
        docStatus,
        duplicateMutation: { mutateAsync: vi.fn() },
        confirmMutation: mutationShape(m.confirmMutate),
        postNowMutation: mutationShape(m.postNowMutate),
        completeMutation: mutationShape(m.completeMutate),
        cancelMutation: mutationShape(m.cancelMutate),
        deleteMutation: mutationShape(m.deleteMutate),
        undoMutation: mutationShape(m.undoMutate),
      }),
    { wrapper: routerWrapper },
  );
  return { m, utils };
}

/** Press Apply correction and accept the question it asks. */
function applyCorrection(utils: ReturnType<typeof renderActions>["utils"]) {
  act(() => utils.result.current.handleApplyCorrection());
  act(() => utils.result.current.handleAction());
}

describe("useDocumentActions.handleApplyCorrection", () => {
  it("asks before confirming and completing a DRAFT correction", () => {
    const { m, utils } = renderActions("DRAFT");

    act(() => utils.result.current.handleApplyCorrection());
    expect(utils.result.current.confirmAction).toBe("applyCorrection");
    expect(m.confirmMutate).not.toHaveBeenCalled();
    expect(m.completeMutate).not.toHaveBeenCalled();
    act(() => utils.result.current.handleAction());

    expect(m.confirmMutate).toHaveBeenCalledOnce();
    // The confirm onSuccess callback must then trigger the complete call.
    const onSuccess = m.confirmMutate.mock.calls[0][1].onSuccess;
    act(() => onSuccess());
    expect(m.completeMutate).toHaveBeenCalledWith(
      { id: "doc-1" },
      expect.any(Object),
    );
  });

  it("asks, then skips confirm and re-completes for a CONFIRMED correction", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => utils.result.current.handleApplyCorrection());
    expect(utils.result.current.confirmAction).toBe("applyCorrection");
    expect(m.completeMutate).not.toHaveBeenCalled();
    act(() => utils.result.current.handleAction());

    expect(m.confirmMutate).not.toHaveBeenCalled();
    expect(m.completeMutate).toHaveBeenCalledWith(
      { id: "doc-1" },
      expect.any(Object),
    );
  });

  it("shows a translated product-aware toast for CORRECTION_ITEM_MISSING", () => {
    const { m, utils } = renderActions("CONFIRMED");

    applyCorrection(utils);

    const onError = m.completeMutate.mock.calls[0][1].onError;
    const structuredError = {
      isAxiosError: true,
      response: {
        data: {
          detail: {
            code: "CORRECTION_ITEM_MISSING",
            message: "Widget no longer exists in the catalog…",
            product: "Widget",
          },
        },
      },
    };
    act(() => onError(structuredError));

    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Widget"));
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("no longer exists in the catalog"),
    );
  });

  it("opens the unit dialog instead of toasting when the correction stops on a unit mismatch", () => {
    const { m, utils } = renderActions("CONFIRMED");

    applyCorrection(utils);
    const onError = m.completeMutate.mock.calls[0][1].onError;
    act(() =>
      onError({
        isAxiosError: true,
        response: {
          data: {
            detail: {
              code: "RECORD_UNIT_MISMATCH",
              message:
                "Widget is kept in g, and this record would be saved in kg.",
              product: "Widget",
              template_unit: "g",
              chosen_unit: "kg",
            },
          },
        },
      }),
    );

    expect(toast.error).not.toHaveBeenCalled();
    expect(utils.result.current.unitMismatch).toEqual({
      product: "Widget",
      templateUnit: "g",
      chosenUnit: "kg",
      payload: {},
    });
    act(() => {
      void utils.result.current.confirmUnitChoice();
    });
    expect(m.completeMutate).toHaveBeenLastCalledWith(
      { id: "doc-1", data: { unit_confirmed_over_template: true } },
      expect.any(Object),
    );
  });

  it("falls back to the generic complete error for unknown codes", () => {
    const { m, utils } = renderActions("CONFIRMED");

    applyCorrection(utils);

    const onError = m.completeMutate.mock.calls[0][1].onError;
    const plainError = {
      isAxiosError: true,
      response: { data: { detail: "Something else broke" } },
    };
    act(() => onError(plainError));

    expect(toast.error).toHaveBeenCalledWith("Something else broke");
  });
});

describe("useDocumentActions session completion", () => {
  it("completes payload-free and reports the backorder the session created", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => {
      void utils.result.current.handleSessionComplete();
    });

    // No execution payload: the scanning session already wrote the received
    // quantities onto the document's lines, and a payload naming some lines
    // would book every other line as delivered in full.
    expect(m.completeMutate.mock.calls[0][0]).toEqual({ id: "doc-1" });
    const onSuccess = m.completeMutate.mock.calls[0][1].onSuccess;
    act(() =>
      onSuccess({
        id: "doc-1",
        status: "COMPLETED",
        generated_backorder_id: "bo-1",
        generated_backorder_number: "IN/2026/014",
      }),
    );

    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("IN/2026/014"),
      expect.objectContaining({
        action: expect.objectContaining({ label: expect.any(String) }),
      }),
    );
  });

  it("says the document completed when there is no backorder", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => {
      void utils.result.current.handleSessionComplete();
    });
    const onSuccess = m.completeMutate.mock.calls[0][1].onSuccess;
    act(() => onSuccess({ id: "doc-1", status: "COMPLETED" }));

    expect(toast.success).toHaveBeenCalledWith(expect.any(String));
    expect(utils.result.current.executionOpen).toBe(false);
  });

  it("carries a dispatch's shipment and still names no line", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => {
      void utils.result.current.handleSessionComplete({
        carrier: "DPD",
        tracking_number: "X2",
      });
    });

    expect(m.completeMutate.mock.calls[0][0]).toEqual({
      id: "doc-1",
      data: { shipment: { carrier: "DPD", tracking_number: "X2" } },
    });
  });
});

describe("useDocumentActions failed dispatch completion", () => {
  it("hands the carrier and tracking number typed in the summary to the Pack step", () => {
    const { m, utils } = renderActions("CONFIRMED");
    const navigate = vi.spyOn(window.history, "replaceState");

    act(() => {
      void utils.result.current.handleSessionComplete({
        carrier: "DPD",
        tracking_number: "TRK-123456",
      });
    });
    const onError = m.completeMutate.mock.calls[0][1].onError;
    act(() =>
      onError({
        isAxiosError: true,
        response: { status: 500, data: {} },
      }),
    );

    expect(toast.error).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        usr: { shipment: { carrier: "DPD", trackingNumber: "TRK-123456" } },
      }),
      "",
      expect.stringContaining("#pack"),
    );
    navigate.mockRestore();
  });

  it("leaves the page alone when a completion without a shipment fails", () => {
    const { m, utils } = renderActions("CONFIRMED");
    const navigate = vi.spyOn(window.history, "replaceState");

    act(() => {
      void utils.result.current.handleSessionComplete();
    });
    act(() =>
      m.completeMutate.mock.calls[0][1].onError({
        isAxiosError: true,
        response: { status: 500, data: {} },
      }),
    );

    expect(navigate).not.toHaveBeenCalled();
    navigate.mockRestore();
  });
});

describe("useDocumentActions unit mismatch", () => {
  const payload = { lines: [{ line_id: "l1", done_quantity: 2 }] };
  const mismatchError = {
    isAxiosError: true,
    response: {
      data: {
        detail: {
          code: "RECORD_UNIT_MISMATCH",
          message: "Widget is kept in g, and this record would be saved in kg.",
          product: "Widget",
          template_unit: "g",
          chosen_unit: "kg",
        },
      },
    },
  };

  it("opens the dialog instead of toasting when a completion stops on the mismatch", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => utils.result.current.handleComplete(payload));
    const onError = m.completeMutate.mock.calls[0][1].onError;
    act(() => onError(mismatchError));

    expect(toast.error).not.toHaveBeenCalled();
    expect(utils.result.current.unitMismatch).toEqual({
      product: "Widget",
      templateUnit: "g",
      chosenUnit: "kg",
      payload,
    });
  });

  it("retries the completion with the confirmation on the same payload", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => utils.result.current.handleComplete(payload));
    act(() => m.completeMutate.mock.calls[0][1].onError(mismatchError));
    act(() => {
      void utils.result.current.confirmUnitChoice();
    });

    expect(m.completeMutate).toHaveBeenLastCalledWith(
      {
        id: "doc-1",
        data: { ...payload, unit_confirmed_over_template: true },
      },
      expect.any(Object),
    );
    // the payload holds what was typed, so the question stays until it is saved
    expect(utils.result.current.unitMismatch).not.toBeNull();
    act(() => m.completeMutate.mock.calls[1][1].onSuccess({ id: "doc-1" }));
    expect(utils.result.current.unitMismatch).toBeNull();
  });

  it("keeps the question and its payload when the retry fails", async () => {
    const { m, utils } = renderActions("CONFIRMED");
    const failure = new Error("down");

    act(() => utils.result.current.handleComplete(payload));
    act(() => m.completeMutate.mock.calls[0][1].onError(mismatchError));
    let sent: unknown;
    act(() => {
      sent = utils.result.current.confirmUnitChoice();
    });
    // The dialog says why itself, so the failure goes back to it.
    const refused = expect(sent).rejects.toBe(failure);
    act(() => m.completeMutate.mock.calls[1][1].onError(failure));
    await refused;

    expect(utils.result.current.unitMismatch?.payload).toEqual(payload);
  });

  it("dismisses without retrying", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => utils.result.current.handleComplete(payload));
    act(() => m.completeMutate.mock.calls[0][1].onError(mismatchError));
    act(() => utils.result.current.dismissUnitMismatch());

    expect(utils.result.current.unitMismatch).toBeNull();
    expect(m.completeMutate).toHaveBeenCalledOnce();
  });

  it("toasts the completed state once the confirmed retry lands", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => utils.result.current.handleComplete(payload));
    act(() => m.completeMutate.mock.calls[0][1].onError(mismatchError));
    act(() => {
      void utils.result.current.confirmUnitChoice();
    });
    const onRetrySuccess = m.completeMutate.mock.calls[1][1].onSuccess;
    act(() => onRetrySuccess({ id: "doc-1", status: "COMPLETED" }));

    expect(toast.success).toHaveBeenCalledWith(expect.any(String));
    expect(utils.result.current.executionOpen).toBe(false);
  });
});

describe("useDocumentActions receipt expiry", () => {
  const payload = {
    lines: [
      { line_id: "l1", done_quantity: 2 },
      { line_id: "l2", done_quantity: 3 },
    ],
  };
  const refusal = {
    isAxiosError: true,
    response: {
      data: {
        detail: {
          code: "RECEIPT_EXPIRY_REQUIRED",
          message:
            "A product taken by earliest expiry cannot be received without an expiry date",
          lines: [
            { line_id: "l1", line_number: 1, product: "Yoghurt" },
            { line_id: "l2", line_number: 2, product: "Butter" },
          ],
        },
      },
    },
  };

  it("asks for the first undated line instead of toasting the refusal", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => utils.result.current.handleComplete(payload));
    act(() => m.completeMutate.mock.calls[0][1].onError(refusal));

    expect(toast.error).not.toHaveBeenCalled();
    expect(utils.result.current.receiptExpiry?.prompt).toEqual({
      lineId: "l1",
      product: "Yoghurt",
    });
  });

  it("keeps the dialog up for the next undated line without retrying yet", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => utils.result.current.handleComplete(payload));
    act(() => m.completeMutate.mock.calls[0][1].onError(refusal));
    act(() =>
      utils.result.current.receiptExpiry?.onConfirm("LOT-1", "2027-01-31"),
    );

    expect(utils.result.current.receiptExpiry?.prompt).toEqual({
      lineId: "l2",
      product: "Butter",
    });
    expect(m.completeMutate).toHaveBeenCalledOnce();
  });

  it("retries the same payload with the lot and expiry of every line", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => utils.result.current.handleComplete(payload));
    act(() => m.completeMutate.mock.calls[0][1].onError(refusal));
    act(() =>
      utils.result.current.receiptExpiry?.onConfirm("LOT-1", "2027-01-31"),
    );
    act(() => utils.result.current.receiptExpiry?.onConfirm("", "2027-02-28"));

    expect(m.completeMutate).toHaveBeenLastCalledWith(
      {
        id: "doc-1",
        data: {
          lines: [
            {
              line_id: "l1",
              done_quantity: 2,
              expiry_date: "2027-01-31",
              batch_number: "LOT-1",
            },
            { line_id: "l2", done_quantity: 3, expiry_date: "2027-02-28" },
          ],
        },
      },
      expect.any(Object),
    );
    act(() => m.completeMutate.mock.calls[1][1].onSuccess({ id: "doc-1" }));
    expect(utils.result.current.receiptExpiry).toBeNull();
  });

  it.each([
    ["completion", "Failed to complete document"],
    ["one-step posting", "Failed to post the document"],
  ])(
    "keeps the question open while a %s is saved and when it fails, and sends every date again",
    (door, sentence) => {
      const posting = door === "one-step posting";
      const { m, utils } = renderActions(posting ? "DRAFT" : "CONFIRMED");
      const send = posting ? m.postNowMutate : m.completeMutate;
      const ask = () => utils.result.current.receiptExpiry;

      if (posting) {
        act(() => utils.result.current.setConfirmAction("postNow"));
        act(() => utils.result.current.handleAction());
      } else {
        act(() => utils.result.current.handleComplete(payload));
      }
      act(() => send.mock.calls[0][1].onError(refusal));
      act(() => ask()?.onConfirm("LOT-1", "2027-01-31"));
      act(() => ask()?.onConfirm("LOT-2", "2027-02-28"));

      expect(ask()?.isLoading).toBe(true);
      // Closing now would leave a refusal nowhere to be said.
      act(() => ask()?.onClose());
      expect(ask()?.prompt.lineId).toBe("l2");

      act(() => send.mock.calls[1][1].onError(new Error()));
      expect(ask()).toMatchObject({
        prompt: { lineId: "l2" },
        isLoading: false,
        serverError: sentence,
      });
      expect(toast.error).not.toHaveBeenCalled();

      act(() => ask()?.onConfirm("LOT-2", "2027-02-28"));
      expect(ask()?.serverError).toBeNull();
      expect(send.mock.calls[2][0]).toEqual(send.mock.calls[1][0]);
      act(() => send.mock.calls[2][1].onSuccess({ id: "doc-1" }));
      expect(ask()).toBeNull();
    },
  );

  it("hands a lot question over to the unit question with the dates in it", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => utils.result.current.handleComplete(payload));
    act(() => m.completeMutate.mock.calls[0][1].onError(refusal));
    act(() =>
      utils.result.current.receiptExpiry?.onConfirm("LOT-1", "2027-01-31"),
    );
    act(() => utils.result.current.receiptExpiry?.onConfirm("", "2027-02-28"));
    act(() =>
      m.completeMutate.mock.calls[1][1].onError({
        isAxiosError: true,
        response: { data: { detail: { code: "RECORD_UNIT_MISMATCH" } } },
      }),
    );

    expect(utils.result.current.receiptExpiry).toBeNull();
    expect(utils.result.current.unitMismatch?.payload).toEqual(
      m.completeMutate.mock.calls[1][0].data,
    );
  });

  it("dismisses without retrying the completion", () => {
    const { m, utils } = renderActions("CONFIRMED");

    act(() => utils.result.current.handleComplete(payload));
    act(() => m.completeMutate.mock.calls[0][1].onError(refusal));
    act(() => utils.result.current.receiptExpiry?.onClose());

    expect(utils.result.current.receiptExpiry).toBeNull();
    expect(m.completeMutate).toHaveBeenCalledOnce();
  });

  it("asks for the dates a one-step posting needs and posts the draft again with them", () => {
    const oneLine = {
      isAxiosError: true,
      response: {
        data: {
          detail: {
            code: "RECEIPT_EXPIRY_REQUIRED",
            message: "A product taken by earliest expiry needs a date",
            lines: [{ line_id: "l1", line_number: 1, product: "Yoghurt" }],
          },
        },
      },
    };
    const { m, utils } = renderActions("DRAFT");

    act(() => utils.result.current.setConfirmAction("postNow"));
    act(() => utils.result.current.handleAction());
    expect(m.postNowMutate).toHaveBeenCalledWith(
      { id: "doc-1" },
      expect.any(Object),
    );

    act(() => m.postNowMutate.mock.calls[0][1].onError(oneLine));
    expect(toast.error).not.toHaveBeenCalled();
    expect(utils.result.current.receiptExpiry?.prompt).toEqual({
      lineId: "l1",
      product: "Yoghurt",
    });

    act(() =>
      utils.result.current.receiptExpiry?.onConfirm("LOT-9", "2027-04-01"),
    );

    expect(m.postNowMutate).toHaveBeenLastCalledWith(
      {
        id: "doc-1",
        data: {
          lines: [
            {
              line_id: "l1",
              batch_number: "LOT-9",
              expiry_date: "2027-04-01",
            },
          ],
        },
      },
      expect.any(Object),
    );
  });

  it("asks which date is right for a lot on record, and keeps the date given before", () => {
    const undated = {
      isAxiosError: true,
      response: {
        data: {
          detail: {
            code: "RECEIPT_EXPIRY_REQUIRED",
            lines: [{ line_id: "l1", line_number: 1, product: "Yoghurt" }],
          },
        },
      },
    };
    const otherDate = {
      isAxiosError: true,
      response: {
        data: {
          detail: {
            code: "LOT_EXPIRY_CONFLICT",
            lines: [
              {
                line_id: "l2",
                line_number: 2,
                product: "Butter",
                lot_name: "LOT-2",
                expiry_date: "2020-05-01",
                known_expiry_date: "2020-03-01",
              },
            ],
          },
        },
      },
    };
    const { m, utils } = renderActions("DRAFT");

    act(() => utils.result.current.setConfirmAction("postNow"));
    act(() => utils.result.current.handleAction());
    act(() => m.postNowMutate.mock.calls[0][1].onError(undated));
    act(() => utils.result.current.receiptExpiry?.onConfirm("", "2020-04-01"));
    act(() => m.postNowMutate.mock.calls[1][1].onError(otherDate));

    expect(utils.result.current.receiptExpiry?.prompt.conflict).toEqual({
      lotName: "LOT-2",
      known: "2020-03-01",
      stated: "2020-05-01",
    });
    act(() =>
      utils.result.current.receiptExpiry?.onChoose("2020-05-01", "2020-03-01"),
    );

    expect(m.postNowMutate.mock.calls[2][0].data).toEqual({
      lines: [
        { line_id: "l1", expiry_date: "2020-04-01" },
        {
          line_id: "l2",
          batch_number: "LOT-2",
          expiry_date: "2020-05-01",
          rejected_expiry_date: "2020-03-01",
        },
      ],
    });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("builds the session's close from the document's own quantities", () => {
    const doc = {
      id: "doc-1",
      lines: [
        {
          id: "l1",
          done_quantity: "2",
          held_quantity: "0",
          discrepancy_code: null,
          discrepancy_reason: null,
        },
        {
          id: "l2",
          done_quantity: "1",
          held_quantity: "0",
          discrepancy_code: "SHORTAGE",
          discrepancy_reason: "one did not arrive",
        },
      ],
    } as unknown as WarehouseDocument;
    const { m, utils } = renderActions("CONFIRMED", doc);

    act(() => {
      void utils.result.current.handleSessionComplete();
    });
    act(() => m.completeMutate.mock.calls[0][1].onError(refusal));
    act(() =>
      utils.result.current.receiptExpiry?.onConfirm("LOT-1", "2027-01-31"),
    );
    act(() => utils.result.current.receiptExpiry?.onConfirm("", "2027-02-28"));

    expect(m.completeMutate).toHaveBeenLastCalledWith(
      {
        id: "doc-1",
        data: {
          lines: [
            {
              line_id: "l1",
              done_quantity: 2,
              expiry_date: "2027-01-31",
              batch_number: "LOT-1",
            },
            {
              line_id: "l2",
              done_quantity: 1,
              expiry_date: "2027-02-28",
              discrepancy_code: "SHORTAGE",
              discrepancy_reason: "one did not arrive",
            },
          ],
        },
      },
      expect.any(Object),
    );
  });
});

describe("useDocumentActions one-step posting", () => {
  it("posts the draft through the post-now mutation", () => {
    const { m, utils } = renderActions("DRAFT");

    act(() => utils.result.current.setConfirmAction("postNow"));
    act(() => utils.result.current.handleAction());

    expect(m.postNowMutate).toHaveBeenCalledWith(
      { id: "doc-1" },
      expect.any(Object),
    );
    expect(m.confirmMutate).not.toHaveBeenCalled();
  });

  it("says the stock moved once the posting lands", () => {
    const { m, utils } = renderActions("DRAFT");

    act(() => utils.result.current.setConfirmAction("postNow"));
    act(() => utils.result.current.handleAction());
    const onSuccess = m.postNowMutate.mock.calls[0][1].onSuccess;
    act(() => onSuccess({ id: "doc-1", status: "COMPLETED" }));

    expect(toast.success).toHaveBeenCalled();
    expect(utils.result.current.confirmAction).toBeNull();
  });

  it("says the document went for approval when the profile requires one", () => {
    const { m, utils } = renderActions("DRAFT");

    act(() => utils.result.current.setConfirmAction("postNow"));
    act(() => utils.result.current.handleAction());
    const onSuccess = m.postNowMutate.mock.calls[0][1].onSuccess;
    act(() => onSuccess({ id: "doc-1", status: "PENDING_APPROVAL" }));

    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("approval"),
    );
    expect(utils.result.current.confirmAction).toBeNull();
  });
});
