import React, { ReactElement } from "react";
import { render, RenderOptions } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, MemoryRouter, useLocation } from "react-router-dom";
import { ModulesProvider } from "../contexts/ModulesContext";
import { I18nextProvider } from "react-i18next";
import i18n from "../i18n/config";

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

interface AllTheProvidersProps {
  children: React.ReactNode;
}

const AllTheProviders = ({ children }: AllTheProvidersProps) => {
  const queryClient = createTestQueryClient();

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <I18nextProvider i18n={i18n}>
          <ModulesProvider>{children}</ModulesProvider>
        </I18nextProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
};

const customRender = (
  ui: ReactElement,
  options?: Omit<RenderOptions, "wrapper">,
) => render(ui, { wrapper: AllTheProviders, ...options });

/**
 * `render` for a screen that writes its own address. The router of `render`
 * reads the `window.location` the test setup stubs, so a write never reaches
 * the screen; this one holds the address itself. `search()` is the query
 * string the screen is at now, without the question mark.
 */
const renderRouted = (
  ui: ReactElement,
  {
    address = "/",
    ...options
  }: Omit<RenderOptions, "wrapper"> & { address?: string } = {},
) => {
  const queryClient = createTestQueryClient();
  let search = "";
  function Address() {
    search = useLocation().search.slice(1);
    return null;
  }
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[address]}>
        <Address />
        <I18nextProvider i18n={i18n}>
          <ModulesProvider>{children}</ModulesProvider>
        </I18nextProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(ui, { wrapper, ...options }), search: () => search };
};

export * from "@testing-library/react";
export {
  customRender as render,
  customRender as renderWithProviders,
  renderRouted,
};
