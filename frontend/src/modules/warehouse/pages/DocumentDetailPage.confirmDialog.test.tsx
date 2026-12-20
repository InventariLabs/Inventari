/**
 * The sentence the confirm dialog opens with has to describe what the server
 * will actually do — the page reads the rule's answer and words it, and a
 * reader decides from that sentence whether to press Confirm.
 *
 * Four states, four properties. When approval is required and a workflow
 * exists the document is handed over and waits; when it is required and no
 * workflow exists the server will refuse, so the sentence refuses first;
 * a configured threshold is worth naming only while the approvals module is
 * switched on; and when nothing gates it the sentence must not invent a
 * hand-off the server will never make.
 */
import { describe, expect, it } from "vitest";
import i18next from "i18next";

import type { DocumentStatus } from "@/modules/warehouse/types";

import { confirmDialogMessage, confirmDialogTitle } from "./DocumentDetailPage";

const doc = { type: "IN", status: "DRAFT" as DocumentStatus };

const t = (key: string, options?: Record<string, unknown>) =>
  i18next.t(`warehouse:${key}`, options) as string;

describe("DocumentDetailPage.confirmDialogMessage", () => {
  it("the approve case says the document waits for a workflow", () => {
    const message = confirmDialogMessage(
      "confirm",
      doc,
      {
        required: true,
        workflowConfigured: true,
        hasThreshold: false,
        approvalsEnabled: true,
      },
      t,
    );

    // It promises the hand-off and nothing else: the document goes to the
    // queue and waits there, so the sentence says so and does not claim a
    // straight run to execution.
    expect(message).toMatch(/approval queue|workflow/i);
    expect(message).toMatch(/continue/i);
    expect(message).not.toMatch(/ready for warehouse execution/i);
  });

  it("the required case with no workflow says confirming will be refused", () => {
    const message = confirmDialogMessage(
      "confirm",
      doc,
      {
        required: true,
        workflowConfigured: false,
        hasThreshold: false,
        approvalsEnabled: true,
      },
      t,
    );

    // This is the state the old sentence walked into: approval required,
    // nobody to give it, and a dialog promising a place in the queue the
    // next click answered with a 400.
    expect(message).not.toMatch(/approval queue/i);
    expect(message).not.toMatch(/ready for warehouse execution/i);
    expect(message).toMatch(/ask your administrator/i);
    expect(message).toMatch(/refused/i);
  });

  it("the one-step press with approval required and no workflow says it will be refused", () => {
    const message = confirmDialogMessage(
      "postNow",
      doc,
      {
        required: true,
        workflowConfigured: false,
        hasThreshold: false,
        approvalsEnabled: true,
      },
      t,
    );

    // The header button read "Send for approval" and the dialog promised the
    // queue, while the server refuses the press until someone can approve.
    expect(message).not.toMatch(/approval queue/i);
    expect(message).toMatch(/ask your administrator/i);
    expect(message).toMatch(/refused/i);
  });

  it.each(["confirm", "postNow"] as const)(
    "tells an account that may add the workflow to add it, on %s",
    (action) => {
      const message = confirmDialogMessage(
        action,
        doc,
        {
          required: true,
          workflowConfigured: false,
          canConfigureApprovals: true,
          hasThreshold: false,
          approvalsEnabled: true,
        },
        t,
      );

      expect(message).not.toMatch(/administrator/i);
      expect(message).toMatch(/create an approval workflow/i);
      expect(message).toMatch(/refused/i);
    },
  );

  it("the one-step press with approval required and a workflow still promises the queue", () => {
    const message = confirmDialogMessage(
      "postNow",
      doc,
      {
        required: true,
        workflowConfigured: true,
        hasThreshold: false,
        approvalsEnabled: true,
      },
      t,
    );

    expect(message).toMatch(/approval queue/i);
  });

  it("the non-approve case promises neither a queue nor a workflow", () => {
    const message = confirmDialogMessage(
      "confirm",
      doc,
      {
        required: false,
        workflowConfigured: false,
        hasThreshold: false,
        approvalsEnabled: true,
      },
      t,
    );

    expect(message).not.toMatch(/approval queue/i);
    expect(message).not.toMatch(/workflow/i);
    expect(message).toMatch(/mark the document ready/i);
    expect(message).toMatch(/continue/i);
  });

  it("a configured threshold is named while the approvals module is on", () => {
    const message = confirmDialogMessage(
      "confirm",
      doc,
      {
        required: false,
        workflowConfigured: false,
        hasThreshold: true,
        approvalsEnabled: true,
      },
      t,
    );

    expect(message).toMatch(/approval threshold/i);
    expect(message).toMatch(/approval queue/i);
    expect(message).toMatch(/continue/i);
  });

  it("a threshold names no queue while the approvals module is off", () => {
    const message = confirmDialogMessage(
      "confirm",
      doc,
      {
        required: false,
        workflowConfigured: false,
        hasThreshold: true,
        approvalsEnabled: false,
      },
      t,
    );

    // The server's gate stands down with the module, so nothing is sent
    // anywhere: the threshold is inert and naming it would promise an
    // exception that cannot happen.
    expect(message).not.toMatch(/approval queue/i);
    expect(message).not.toMatch(/threshold/i);
    expect(message).toMatch(/mark the document ready/i);
    expect(message).toMatch(/continue/i);
  });

  it("the one-step press on a record-only document says nothing will move", () => {
    // A recipe's internal issue was posted by the picking session; posting
    // the draft only keeps the register's copy, and "posts its stock
    // movement now" was the sentence the next screen disproved.
    const message = confirmDialogMessage(
      "postNow",
      { type: "INTERNAL_OUT", status: "DRAFT", stock_already_applied: true },
      {
        required: false,
        workflowConfigured: false,
        hasThreshold: false,
        approvalsEnabled: true,
      },
      t,
    );

    expect(message).toMatch(/already changed in the step/i);
    expect(message).toMatch(/stock does not change/i);
    expect(message).not.toMatch(/undo it right after/i);
  });

  describe("when nobody could decide the stage the document would wait at", () => {
    const base = {
      required: true,
      workflowConfigured: true,
      hasThreshold: false,
      approvalsEnabled: true,
    };

    it("names the stage and says the approval queue will not decide it", () => {
      const message = confirmDialogMessage(
        "confirm",
        doc,
        {
          ...base,
          deadEnd: {
            reason: "named_approvers_cannot_decide",
            stage: "Peer review",
          },
        },
        t,
      );

      // The old sentence promised "the approval queue" for a request that no
      // queue would ever show; the new one says why and what ends the wait.
      expect(message).not.toMatch(/send this document to the approval queue/i);
      expect(message).toMatch(/nobody could decide it/i);
      expect(message).toMatch(/“Peer review”/);
      expect(message).toMatch(/cannot see approvals/i);
      expect(message).toMatch(/withdrawn/i);
    });

    it("says the asker is the only one who could approve", () => {
      const message = confirmDialogMessage(
        "confirm",
        doc,
        {
          ...base,
          deadEnd: {
            reason: "only_the_requester_can_decide",
            stage: "Manager Approval",
          },
        },
        t,
      );

      expect(message).toMatch(/the only person who can approve/i);
      expect(message).toMatch(/is you/i);
    });

    it("says nobody holds the grant", () => {
      const message = confirmDialogMessage(
        "confirm",
        doc,
        {
          ...base,
          deadEnd: {
            reason: "no_approver_in_organization",
            stage: "Manager Approval",
          },
        },
        t,
      );

      expect(message).toMatch(/nobody in this organization holds it/i);
    });

    it("the one-step Send for approval dialog names the stage and what ends the wait", () => {
      const named = confirmDialogMessage(
        "postNow",
        doc,
        {
          ...base,
          deadEnd: {
            reason: "named_approvers_cannot_decide",
            stage: "Director",
          },
        },
        t,
      );
      expect(named).not.toMatch(/once approved, it is posted/i);
      expect(named).toMatch(/nobody could decide it/i);
      expect(named).toMatch(/“Director”/);
      expect(named).toMatch(/given access/i);

      const onlyYou = confirmDialogMessage(
        "postNow",
        doc,
        {
          ...base,
          deadEnd: { reason: "only_the_requester_can_decide", stage: "Lead" },
        },
        t,
      );
      expect(onlyYou).toMatch(/is you/i);

      const nobody = confirmDialogMessage(
        "postNow",
        doc,
        {
          ...base,
          deadEnd: { reason: "no_approver_in_organization", stage: "Lead" },
        },
        t,
      );
      expect(nobody).toMatch(/nobody in this organization holds it/i);

      // Every stage decidable: the ordinary consequence stays.
      const plain = confirmDialogMessage(
        "postNow",
        doc,
        { ...base, deadEnd: null },
        t,
      );
      expect(plain).toMatch(/once approved, it is posted/i);
      expect(plain).not.toMatch(/nobody could decide/i);
    });

    it("keeps the plain sentence when the stage can be decided", () => {
      const message = confirmDialogMessage(
        "confirm",
        doc,
        { ...base, deadEnd: null },
        t,
      );

      expect(message).toMatch(/approval queue/i);
      expect(message).not.toMatch(/nobody could decide/i);
    });
  });
});

describe("the cancel dialog asks its question once", () => {
  const facts = {
    required: false,
    workflowConfigured: false,
    hasThreshold: false,
    approvalsEnabled: false,
  };

  it("the message does not repeat the title's question", () => {
    const title = confirmDialogTitle("cancel", t);
    for (const status of ["DRAFT", "CONFIRMED"] as DocumentStatus[]) {
      for (const type of ["IN", "OUT"]) {
        const message = confirmDialogMessage(
          "cancel",
          { type, status },
          facts,
          t,
        );
        expect(title).toBe("Cancel this document?");
        expect(message).not.toMatch(/^Cancel this document\?/);
        expect(message).toMatch(/cannot be undone/i);
      }
    }
  });
});

describe("DocumentDetailPage.confirmDialogTitle", () => {
  it("asks 'Post this document?' only where the press posts", () => {
    expect(confirmDialogTitle("postNow", t)).toBe("Post this document?");
  });

  it("asks to send for approval where the press only sends it to the queue", () => {
    // The button read "Send for approval" and the dialog it opened asked
    // "Post this document?" with a "Post" button.
    expect(confirmDialogTitle("postNow", t, true)).toBe(
      "Send this document for approval?",
    );
  });
});

describe("the dialog that applies a correction", () => {
  const facts = {
    required: false,
    workflowConfigured: false,
    hasThreshold: false,
    approvalsEnabled: true,
  };
  const correction = { type: "CORRECTION", status: "DRAFT" };

  it("asks before applying it, as posting a receipt does", () => {
    expect(confirmDialogTitle("applyCorrection", t)).toBe(
      "Apply this correction?",
    );
    const message = confirmDialogMessage(
      "applyCorrection",
      correction,
      facts,
      t,
    );
    expect(message).toMatch(/changes the stock/i);
    expect(message).toMatch(/cannot be undone/i);
    expect(message).toMatch(/continue/i);
  });
});

describe("the dialog that reverses a posted document", () => {
  const facts = {
    required: false,
    workflowConfigured: false,
    hasThreshold: false,
    approvalsEnabled: true,
  };
  const undo = (type: string) =>
    confirmDialogMessage("undo", { type, status: "COMPLETED" }, facts, t);

  // Reversing a receipt takes the goods off the shelf, so "goes back on it"
  // was the opposite of what the press does.
  it.each(["IN", "INTERNAL_IN"])("says a %s receipt leaves stock", (type) => {
    expect(undo(type)).toMatch(/takes the received goods out of stock/i);
    expect(undo(type)).not.toMatch(/puts the stock back/i);
  });

  it("says a move goes back to where it was", () => {
    expect(undo("INT")).toMatch(/back where they came from/i);
  });

  it("keeps the return-to-stock sentence for an issue", () => {
    expect(undo("OUT")).toMatch(/puts the stock back/i);
  });
});
