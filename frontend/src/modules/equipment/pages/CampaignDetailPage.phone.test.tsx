import { useState, type ReactNode } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { signInWith, signOut } from "@/test/auth";
import { server } from "@/test/mocks/server";
import { renderRouted } from "@/test/utils";
import { mockPhoneViewport } from "@/test/viewport";
import CampaignDetailPage from "./CampaignDetailPage";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useModules: () => ({
    enabledModules: ["equipment"],
    isModuleEnabled: () => true,
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

function HeaderHost({ children }: { children: ReactNode }) {
  const [data, setData] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      <div>{data.actions}</div>
      {children}
      <output>{useLocation().pathname}</output>
    </PageHeaderContext.Provider>
  );
}

const renderCampaign = (status: "DRAFT" | "ACTIVE") => {
  server.use(
    http.get("/api/v1/equipment/campaigns/scope-preview", () =>
      HttpResponse.json({
        assets: 1,
        people: 1,
        without_email: 0,
        holders: ["Alice Nowak"],
      }),
    ),
    http.get("/api/v1/equipment/campaigns/k1", () =>
      HttpResponse.json({
        id: "k1",
        name: "Autumn check",
        description: "Laptops of the sales team",
        scope_type: "ALL",
        scope_filter_id: null,
        launched_at: null,
        deadline: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        reminder_days_before: 7,
        status,
        email_subject: null,
        stats: { total: 0, confirmed: 0, disputed: 0, pending: 0, expired: 0 },
        responses: [],
      }),
    ),
  );
  return renderRouted(
    <HeaderHost>
      <Routes>
        <Route
          path="/equipment/campaigns/:id"
          element={<CampaignDetailPage />}
        />
        <Route path="*" element={null} />
      </Routes>
    </HeaderHost>,
    { address: "/equipment/campaigns/k1" },
  );
};

const chooseFromMenu = async (name: string) => {
  await userEvent.click(
    await screen.findByRole("button", { name: "More actions" }),
  );
  await userEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name }),
  );
};

beforeEach(() => signInWith(["equipment:read", "equipment:write"]));
afterEach(signOut);

describe("An attestation's page on a phone", () => {
  it("says what the list's row leaves out, and deletes a draft", async () => {
    mockPhoneViewport();
    const deleted = vi.fn();
    server.use(
      http.delete("/api/v1/equipment/campaigns/:id", ({ params }) => {
        deleted(params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderCampaign("DRAFT");
    expect(
      await screen.findByText("Laptops of the sales team"),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Alice Nowak/)).toBeInTheDocument();

    await chooseFromMenu("Delete");
    expect(deleted).not.toHaveBeenCalled();
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(deleted).toHaveBeenCalledWith("k1"));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        /^\/equipment\/campaigns$/,
      ),
    );
  });

  it("calls a launched one off", async () => {
    mockPhoneViewport();
    const cancelled = vi.fn();
    server.use(
      http.post("/api/v1/equipment/campaigns/:id/cancel", ({ params }) => {
        cancelled(params.id);
        return HttpResponse.json({});
      }),
    );
    renderCampaign("ACTIVE");
    await chooseFromMenu("Call off");
    await userEvent.click(
      await screen.findByRole("button", { name: "Call it off" }),
    );
    await waitFor(() => expect(cancelled).toHaveBeenCalledWith("k1"));
  });

  it("leaves both to the list from a tablet up", async () => {
    renderCampaign("ACTIVE");
    expect(
      await screen.findByRole("button", { name: "Complete" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Call off" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Laptops of the sales team"),
    ).not.toBeInTheDocument();
  });
});
