import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "@/test/mocks/server";
import CreateApiKeyModal from "../components/CreateApiKeyModal";

const option = (key: string) => ({
  key,
  label_key: `permissions:system.${key.replace(/:/g, "_")}`,
  description_key: null,
});

/** The name, not the search over the permissions below it. */
const nameField = () => screen.getByRole("textbox", { name: /^name/i });

const capabilities = (scopes: string[]) => ({
  catalog: [
    option("items:read"),
    option("items:write"),
    option("items:delete"),
    {
      ...option("printing:agent"),
      label_key: "printing:permissions.agent",
      module: "printing",
      module_display_name: "Printing",
    },
  ],
  grantable: ["items:read", "items:write", "items:delete", "printing:agent"],
  default_permissions: ["items:read", "org:read"],
  withheld_permissions: ["org:settings:write"],
  admin_areas_blocked: true,
  header: "X-API-Key",
  scopes: scopes.map((name) => ({ name, permissions: ["printing:agent"] })),
});

function renderModal(onSubmit = vi.fn(), onCancel = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <CreateApiKeyModal
        isLoading={false}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    </QueryClientProvider>,
  );
  return onSubmit;
}

describe("CreateApiKeyModal", () => {
  it("keeps the title and a way to close outside what scrolls", async () => {
    server.use(
      http.get("/api/v1/api-keys/capabilities", () =>
        HttpResponse.json(capabilities([])),
      ),
    );
    const onCancel = vi.fn();
    renderModal(vi.fn(), onCancel);
    await screen.findByRole("checkbox", { name: /delete/i });

    const title = screen.getByRole("heading", { name: "Generate New API Key" });
    const close = screen.getByRole("button", { name: "Close" });
    expect(title.closest(".overflow-y-auto")).toBeNull();
    expect(close.closest(".overflow-y-auto")).toBeNull();
    await userEvent.click(close);
    expect(onCancel).toHaveBeenCalled();
  });

  it("gives Cancel the bordered outline the other dialogs use", async () => {
    server.use(
      http.get("/api/v1/api-keys/capabilities", () =>
        HttpResponse.json(capabilities([])),
      ),
    );
    renderModal();

    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveClass("border", "border-border");
  });

  it("issues a printing key when asked for one", async () => {
    server.use(
      http.get("/api/v1/api-keys/capabilities", () =>
        HttpResponse.json(capabilities(["printing"])),
      ),
    );
    const onSubmit = renderModal();

    await userEvent.type(nameField(), "garage printer");
    await userEvent.selectOptions(
      await screen.findByRole("combobox", { name: /what the key is for/i }),
      "printing",
    );
    await userEvent.click(
      screen.getByRole("button", { name: /generate key/i }),
    );

    expect(onSubmit).toHaveBeenCalledWith(
      "garage printer",
      null,
      ["printing"],
      ["printing:agent"],
    );
  });

  it("issues an ordinary key with the default set the reader may grant", async () => {
    server.use(
      http.get("/api/v1/api-keys/capabilities", () =>
        HttpResponse.json(capabilities(["printing"])),
      ),
    );
    const onSubmit = renderModal();

    await screen.findByRole("combobox", { name: /what the key is for/i });
    await userEvent.type(nameField(), "backup script");
    await userEvent.click(
      screen.getByRole("button", { name: /generate key/i }),
    );

    // `org:read` is in the default set but not the reader's to grant, and the
    // default carries no write permission: that is a tick somebody puts there.
    expect(onSubmit).toHaveBeenCalledWith(
      "backup script",
      null,
      [],
      ["items:read"],
    );
    const [, , , permissions] = onSubmit.mock.calls[0] as [
      string,
      null,
      string[],
      string[],
    ];
    expect(permissions.every((p) => p.endsWith(":read"))).toBe(true);
  });

  it("offers no choice where the server knows no scope", async () => {
    server.use(
      http.get("/api/v1/api-keys/capabilities", () =>
        HttpResponse.json(capabilities([])),
      ),
    );
    renderModal();

    await waitFor(() =>
      expect(
        screen.queryByRole("combobox", { name: /what the key is for/i }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
  });

  it("issues the permissions ticked, and only those", async () => {
    server.use(
      http.get("/api/v1/api-keys/capabilities", () =>
        HttpResponse.json(capabilities([])),
      ),
    );
    const onSubmit = renderModal();

    await userEvent.type(nameField(), "importer");
    await userEvent.click(
      await screen.findByRole("checkbox", {
        name: "Add products and change stock levels",
      }),
    );
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Delete products" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: /generate key/i }),
    );

    expect(onSubmit).toHaveBeenCalledWith(
      "importer",
      null,
      [],
      ["items:delete", "items:read", "items:write"],
    );
  });

  describe("with permissions of more than one module", () => {
    beforeEach(() => {
      server.use(
        http.get("/api/v1/api-keys/capabilities", () =>
          HttpResponse.json(capabilities([])),
        ),
      );
    });

    const search = () =>
      screen.findByRole("textbox", { name: /find a permission/i });

    it("files them under their module, open where the key holds something", async () => {
      renderModal();

      const general = await screen.findByRole("button", { name: /^General/ });
      const printing = screen.getByRole("button", { name: /^Label Printing/ });
      expect(general).toHaveAttribute("aria-expanded", "true");
      expect(general).toHaveTextContent("1 of 3");
      expect(printing).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByText("Act as a print agent")).toBeNull();

      await userEvent.click(printing);
      expect(
        screen.getByRole("checkbox", { name: "Act as a print agent" }),
      ).not.toBeChecked();
    });

    it("finds a permission in a closed module, and says when none matches", async () => {
      renderModal();

      await userEvent.type(await search(), "print agent");
      expect(
        screen.getByRole("checkbox", { name: "Act as a print agent" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("checkbox", { name: "Delete products" }),
      ).toBeNull();

      await userEvent.clear(await search());
      await userEvent.type(await search(), "zebra");
      expect(screen.getByRole("status")).toHaveTextContent(
        'No results for "zebra"',
      );
    });

    it("ticks a heading for the rows on screen, never a hidden one", async () => {
      const onSubmit = renderModal();
      await userEvent.type(nameField(), "cleaner");

      await userEvent.type(await search(), "delete");
      await userEvent.click(screen.getByRole("checkbox", { name: "General" }));
      await userEvent.clear(await search());
      await userEvent.click(
        screen.getByRole("button", { name: /generate key/i }),
      );

      expect(onSubmit).toHaveBeenCalledWith(
        "cleaner",
        null,
        [],
        ["items:delete", "items:read"],
      );
    });

    it("issues no key when Enter ends a search", async () => {
      const onSubmit = renderModal();
      await userEvent.type(nameField(), "assistant");

      await userEvent.type(await search(), "products{Enter}");

      expect(onSubmit).not.toHaveBeenCalled();
    });
  });

  it("offers only what the reader may grant, and names what no key carries", async () => {
    server.use(
      http.get("/api/v1/api-keys/capabilities", () =>
        HttpResponse.json(capabilities([])),
      ),
    );
    renderModal();
    const sheet = await screen.findByRole("dialog");

    expect(
      await within(sheet).findByRole("checkbox", {
        name: "Read products and stock levels",
      }),
    ).toBeChecked();
    expect(
      within(sheet).getByRole("checkbox", {
        name: "Add products and change stock levels",
      }),
    ).not.toBeChecked();
    expect(
      within(sheet).queryByRole("checkbox", { name: /organization/i }),
    ).not.toBeInTheDocument();
    expect(within(sheet).getByText("Never on a key")).toBeInTheDocument();
    expect(
      within(sheet).getByText(/Change organization settings/),
    ).toBeInTheDocument();
  });

  it("issues nothing with every permission unticked", async () => {
    server.use(
      http.get("/api/v1/api-keys/capabilities", () =>
        HttpResponse.json(capabilities([])),
      ),
    );
    renderModal();

    await userEvent.type(nameField(), "nothing");
    await userEvent.click(
      await screen.findByRole("checkbox", {
        name: "Read products and stock levels",
      }),
    );

    expect(
      screen.getByRole("button", { name: /generate key/i }),
    ).toBeDisabled();
  });

  it("says inside the sheet what a scoped key gets instead of the ticks", async () => {
    server.use(
      http.get("/api/v1/api-keys/capabilities", () =>
        HttpResponse.json(capabilities(["printing"])),
      ),
    );
    renderModal();
    const sheet = await screen.findByRole("dialog");
    await within(sheet).findByRole("checkbox", {
      name: "Add products and change stock levels",
    });

    await userEvent.selectOptions(
      within(sheet).getByRole("combobox", { name: /what the key is for/i }),
      "printing",
    );

    expect(within(sheet).getByText(/works only for/i)).toBeInTheDocument();
    expect(within(sheet).getByText("Act as a print agent")).toBeInTheDocument();
    expect(within(sheet).queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("says the scopes could not be loaded, and loads them on retry", async () => {
    let failing = true;
    server.use(
      http.get("/api/v1/api-keys/capabilities", () =>
        failing
          ? HttpResponse.json({ detail: "boom" }, { status: 500 })
          : HttpResponse.json(capabilities(["printing"])),
      ),
    );
    renderModal();

    expect(
      await screen.findByText(/could not be loaded, so no key can be created/i),
    ).toBeInTheDocument();
    await userEvent.type(nameField(), "blind");
    expect(
      screen.getByRole("button", { name: /generate key/i }),
    ).toBeDisabled();
    failing = false;
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(
      await screen.findByRole("combobox", { name: /what the key is for/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/could not be loaded, so no key can be created/i),
    ).not.toBeInTheDocument();
  });

  describe("leaving a filled-in form", () => {
    beforeEach(() => {
      server.use(
        http.get("/api/v1/api-keys/capabilities", () =>
          HttpResponse.json(capabilities([])),
        ),
      );
    });

    it("closes at once while nothing was entered", async () => {
      const onCancel = vi.fn();
      renderModal(vi.fn(), onCancel);

      await userEvent.keyboard("{Escape}");

      expect(onCancel).toHaveBeenCalledOnce();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("asks before Escape throws away a typed name, and closes on Discard", async () => {
      const onCancel = vi.fn();
      renderModal(vi.fn(), onCancel);
      await userEvent.type(nameField(), "garage printer");

      await userEvent.keyboard("{Escape}");

      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      expect(onCancel).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole("button", { name: "Discard" }));
      expect(onCancel).toHaveBeenCalledOnce();
    });

    it("asks before a tap on the backdrop or Cancel throws it away", async () => {
      const onCancel = vi.fn();
      renderModal(vi.fn(), onCancel);
      await userEvent.type(nameField(), "garage printer");

      const backdrop = screen.getByRole("dialog").parentElement as HTMLElement;
      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);
      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      await userEvent.click(
        screen.getByRole("button", { name: "Keep editing" }),
      );

      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      expect(onCancel).not.toHaveBeenCalled();
    });
  });
});
