/**
 * A condition other than the default, a note or a chosen place is an answer
 * the reader gave for the whole batch: every exit asks before dropping it.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { QueryWrapper } from "@/test/queryWrapper";
import { BulkReturnModal } from "./BulkReturnModal";

function open() {
  server.use(
    http.get("/api/v1/locations", () => HttpResponse.json(onePage([]))),
    http.get("/api/v1/locations*", () => HttpResponse.json([])),
  );
  const onClose = vi.fn();
  render(
    <QueryWrapper>
      <BulkReturnModal
        selectedCount={3}
        returnableCount={3}
        isPending={false}
        onConfirm={vi.fn()}
        onClose={onClose}
      />
    </QueryWrapper>,
  );
  return onClose;
}

describe("BulkReturnModal — leaving with an answer given", () => {
  it("closes at once while the defaults stand", async () => {
    const onClose = open();

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks before Escape throws away a typed note, and closes on Discard", async () => {
    const onClose = open();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Whole batch water-damaged" },
    });

    fireEvent.keyDown(document, { key: "Escape" });

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("asks before Cancel throws away a chosen condition", async () => {
    const onClose = open();
    fireEvent.click(screen.getByRole("radio", { name: /^damaged/i }));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
