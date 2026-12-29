import { useState } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import type { Backups } from "@/lib/api/admin";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { useAuthStore } from "@/store/authStore";
import { server } from "@/test/mocks/server";
import type { User } from "@/types";
import SettingsBackupsSection from "./SettingsBackupsSection";

const PATH = "/api/v1/admin/backups";
const OWNER: User = {
  id: "1",
  email: "owner@example.com",
  role: "admin",
  is_active: true,
  is_superuser: true,
  is_blocked: false,
  permissions: [],
};

const HEALTHY: Backups = {
  is_set_up: true,
  is_responding: true,
  is_ordered: false,
  is_running: false,
  is_stopped: false,
  failure: null,
  is_encrypted: false,
  restore_checked_at: null,
  files_are_elsewhere: false,
  backups: [
    {
      taken_at: "2026-10-02T12:00:00Z",
      kept_as: ["daily", "weekly"],
      database_bytes: 1024 * 1024,
      files_bytes: 1024 * 1024,
      files: 386,
      people: 14,
      products: 1240,
      stock_records: 5310,
    },
    {
      taken_at: "2026-10-01T12:00:00Z",
      kept_as: ["daily"],
      database_bytes: 1024 * 1024,
      files_bytes: null,
      files: null,
      people: null,
      products: null,
      stock_records: null,
    },
  ],
};

function Page() {
  const [data, setHeader] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader }}>
      {data.actions}
      <SettingsBackupsSection />
    </PageHeaderContext.Provider>
  );
}

/** Render over a server in *state*; the counts say what it was asked. */
function renderPage(state: Backups) {
  const asked = { reads: 0, orders: 0 };
  let held = state;
  server.use(
    http.get(PATH, () => {
      asked.reads += 1;
      return HttpResponse.json(held);
    }),
    http.post(`${PATH}/order`, () => {
      asked.orders += 1;
      held = { ...held, is_ordered: true };
      return HttpResponse.json(held, { status: 202 });
    }),
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return asked;
}

const orderButton = () => screen.findByRole("button", { name: "Back up now" });

describe("SettingsBackupsSection", () => {
  beforeEach(() => {
    useAuthStore.setState({ user: OWNER });
  });

  it("lists every backup with what it holds", async () => {
    renderPage(HEALTHY);

    const table = await screen.findByRole("table", {
      name: "Backups, newest first",
    });
    const [, newest, older] = within(table).getAllByRole("row");
    expect(newest).toHaveTextContent("daily, weekly");
    expect(newest).toHaveTextContent("1,240");
    expect(newest).toHaveTextContent("5,310");
    expect(newest).toHaveTextContent("386");
    expect(newest).toHaveTextContent("2.0 MB");
    // An older backup carries no counts, and its photographs were not archived.
    expect(older).toHaveTextContent("—");
    expect(older).toHaveTextContent("missing");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("orders one backup and says it is being made", async () => {
    const user = userEvent.setup();
    const asked = renderPage(HEALTHY);

    await user.click(await orderButton());

    expect(await screen.findByRole("status")).toHaveTextContent(
      "A backup is being made",
    );
    expect(await orderButton()).toBeDisabled();
    expect(asked.orders).toBe(1);
  });

  it("takes no order while the backup service is silent", async () => {
    renderPage({ ...HEALTHY, is_responding: false });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The backup service is not answering",
    );
    expect(await orderButton()).toBeDisabled();
  });

  it.each([
    [
      "database" as const,
      "the database could not be copied",
      "the uploaded photos",
    ],
    [
      "files" as const,
      "the uploaded photos and attachments could not be copied",
      "the database could not be copied",
    ],
  ])("says which part fails: %s", async (part, said, notSaid) => {
    renderPage({
      ...HEALTHY,
      failure: { part, since: "2026-10-02T02:00:00Z" },
    });

    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent(said);
    expect(notice).not.toHaveTextContent(notSaid);
  });

  it("warns when there has been no new backup for a day", async () => {
    renderPage({ ...HEALTHY, is_stopped: true });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "There has been no new backup for more than a day",
    );
  });

  it("says files kept in S3 are not in the backups", async () => {
    renderPage({ ...HEALTHY, files_are_elsewhere: true });

    expect(
      await screen.findByText(/in your S3 bucket, which these backups/),
    ).toBeInTheDocument();
    expect(screen.queryByText("missing")).toBeNull();
  });

  it("sends the reader to the guide where no backup service runs", async () => {
    renderPage({
      ...HEALTHY,
      is_set_up: false,
      is_responding: false,
      backups: [],
    });

    expect(
      await screen.findByText("No backup service runs here"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /How backups work/ }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("DEPLOYMENT.md#database-backups"),
    );
    expect(screen.queryByRole("button", { name: "Back up now" })).toBeNull();
  });

  it("asks the server for nothing when the reader is not its superuser", async () => {
    useAuthStore.setState({ user: { ...OWNER, is_superuser: false } });
    const asked = renderPage(HEALTHY);

    expect(
      await screen.findByText("You do not have access to this"),
    ).toBeInTheDocument();
    await expect(
      waitFor(() => expect(asked.reads).toBeGreaterThan(0), { timeout: 200 }),
    ).rejects.toThrow();
  });

  it("shows no backups in the public demo", async () => {
    server.use(
      http.get("/api/v1/auth/init-status", () =>
        HttpResponse.json({ initialized: true, is_demo: true }),
      ),
    );
    renderPage(HEALTHY);

    expect(
      await screen.findByText(/This is the public demo/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
