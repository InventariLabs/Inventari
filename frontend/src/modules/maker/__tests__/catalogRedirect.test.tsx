import { describe, expect, it } from "vitest";
import { Suspense } from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { moduleRegistry } from "@/lib/moduleRegistry";
import "@/modules/maker/module";

const routes = moduleRegistry.getModule("maker")?.routes ?? [];

/** Opens `address` over the module's own route for it, if it has one. */
function open(address: string) {
  render(
    <MemoryRouter initialEntries={[address]}>
      <Suspense>
        <Routes>
          {routes
            .filter((route) => route.path === address && address !== "/maker")
            .map(({ path, component: Screen }) => (
              <Route key={path} path={path} element={<Screen />} />
            ))}
          <Route path="/maker" element={<p>catalog</p>} />
          <Route path="*" element={<p>not found</p>} />
        </Routes>
      </Suspense>
    </MemoryRouter>,
  );
}

describe("maker addresses with no screen of their own", () => {
  it.each(["/maker/recipes", "/maker/bom"])(
    "sends %s to the catalog",
    async (address) => {
      open(address);

      expect(await screen.findByText("catalog")).toBeInTheDocument();
    },
  );
});
