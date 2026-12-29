/** Where the warehouse opens, by what the reader may do in it. */
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import DocumentsLegacyRedirect from "./DocumentsLegacyRedirect";
import WarehouseStartPage from "./WarehouseStartPage";

vi.mock("./DocumentsTodoPage", () => ({
  default: () => <div>To do list</div>,
}));

function renderAt(address: string) {
  return render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/warehouse" element={<WarehouseStartPage />} />
        <Route path="/old" element={<DocumentsLegacyRedirect />} />
        <Route path="/warehouse/requests" element={<div>My requests</div>} />
        <Route path="/warehouse/history" element={<div>History</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(signOut);

describe("the warehouse's first screen", () => {
  it.each(["/warehouse", "/old"])(
    "takes somebody who may only ask to their requests (%s)",
    (address) => {
      signInWith(["warehouse:request"]);
      renderAt(address);

      expect(screen.getByText("My requests")).toBeInTheDocument();
    },
  );

  it("stays on the To do list for somebody who reads the warehouse", () => {
    signInWith(["warehouse:read", "warehouse:request"]);
    renderAt("/warehouse");

    expect(screen.getByText("To do list")).toBeInTheDocument();
  });
});
