import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { QueryWrapper } from "@/test/queryWrapper";
import { server } from "@/test/mocks/server";
import DataCopyRow from "./DataCopyRow";

const PATH = "*/api/v1/organizations/data-export";

const job = (over: Record<string, unknown>) => ({
  id: "job-1",
  status: "running",
  total: 200,
  processed: 84,
  size_bytes: null,
  error: null,
  created_at: "2026-03-01T10:00:00Z",
  expires_at: "2026-03-02T10:00:00Z",
  ...over,
});

const done = job({ status: "done", processed: 200, size_bytes: 2_621_440 });

function renderRow() {
  return render(<DataCopyRow />, { wrapper: QueryWrapper });
}

describe("DataCopyRow", () => {
  it("asks for a copy, says how far it is and then offers the file", async () => {
    let latest: ReturnType<typeof job> | null = null;
    server.use(
      http.get(PATH, () => HttpResponse.json(latest)),
      http.post(PATH, () => {
        latest = job({});
        return HttpResponse.json(latest, { status: 202 });
      }),
    );
    renderRow();

    const ask = screen.getByRole("button", { name: /Copy of all data/ });
    await waitFor(() => expect(ask).toBeEnabled());
    fireEvent.click(ask);

    expect(
      await screen.findByText("Preparing the copy: 42%"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button")).toBeDisabled();

    latest = done;
    const link = await screen.findByRole(
      "link",
      { name: /Download the copy/ },
      { timeout: 4000 },
    );
    expect(link).toHaveAttribute(
      "href",
      "/api/v1/organizations/data-export/job-1/file",
    );
    expect(link).toHaveTextContent("2.5 MB · available until");
  });

  it("makes a new copy in place of a ready one", async () => {
    server.use(
      http.get(PATH, () => HttpResponse.json(done)),
      http.post(PATH, () =>
        HttpResponse.json(job({ id: "job-2", processed: 0 }), { status: 202 }),
      ),
    );
    renderRow();

    fireEvent.click(await screen.findByRole("button", { name: "New copy" }));

    expect(
      await screen.findByText("Preparing the copy: 0%"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("says why the last copy failed and lets it be asked for again", async () => {
    const reason = "The copy was interrupted.";
    server.use(
      http.get(PATH, () =>
        HttpResponse.json(job({ status: "failed", error: reason })),
      ),
    );
    renderRow();

    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    expect(screen.getByRole("button")).toBeEnabled();
  });

  it("offers to read again when it cannot tell whether there is a copy", async () => {
    server.use(http.get(PATH, () => HttpResponse.json({}, { status: 500 })));
    renderRow();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not check for a copy of the data.",
    );
    expect(screen.queryByText("Copy of all data")).not.toBeInTheDocument();
  });
});
