import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { RecordNotFound } from "./RecordNotFound";

const navigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual =
    await vi.importActual<typeof import("react-router-dom")>(
      "react-router-dom",
    );
  return { ...actual, useNavigate: () => navigate };
});

const renderIt = () =>
  render(
    <MemoryRouter>
      <RecordNotFound
        title="Document not found"
        backTo="/warehouse"
        backLabel="Back to list"
      />
    </MemoryRouter>,
  );

describe("RecordNotFound", () => {
  it("names what was not found", () => {
    renderIt();
    expect(screen.getByText("Document not found")).toBeInTheDocument();
  });

  it("names the tab after what was not found, and hands the title back on leaving", () => {
    document.title = "Inventari";
    const { unmount } = renderIt();
    expect(document.title).toBe("Document not found · Inventari");
    unmount();
    expect(document.title).toBe("Inventari");
  });

  it("leaves the tab with the page header that stays when the not-found screen goes", () => {
    document.title = "Inventari";
    renderHook(() => useDocumentTitle("Purchase Orders"));
    const { unmount } = renderIt();
    unmount();
    expect(document.title).toBe("Purchase Orders · Inventari");
  });

  it("offers one way onwards, and it leads to the list", async () => {
    const user = userEvent.setup();
    renderIt();
    await user.click(screen.getByRole("button", { name: "Back to list" }));
    expect(navigate).toHaveBeenCalledWith("/warehouse");
  });

  it("does not offer a retry — a 404 does not become an answer by asking twice", () => {
    renderIt();
    expect(
      screen.queryByRole("button", { name: /retry|try again|ponów/i }),
    ).not.toBeInTheDocument();
  });

  it("says why and names the way back when the screen gives only a title", () => {
    render(
      <MemoryRouter>
        <RecordNotFound title="Document not found" backTo="/warehouse" />
      </MemoryRouter>,
    );
    expect(
      screen.getByText("It may have been deleted, or the link is wrong."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Back to the list" }),
    ).toBeInTheDocument();
  });

  it("gives the shell a heading and a back arrow, and takes them back on leaving", () => {
    const setHeader = vi.fn();
    const { unmount } = render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
        <MemoryRouter>
          <RecordNotFound
            title="Document not found"
            backTo="/warehouse"
            pageTitle="Documents"
          />
        </MemoryRouter>
      </PageHeaderContext.Provider>,
    );
    expect(setHeader).toHaveBeenLastCalledWith({
      title: "Documents",
      backTo: "/warehouse",
    });
    unmount();
    expect(setHeader).toHaveBeenLastCalledWith({});
  });
});
